import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendFile, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listGrok, watchGrok } from '../src/main/grok'
import type { HookInput } from '../src/shared/types'

const id = '019428f3-a122-7b6b-9c8e-93b7410a6425'
const other = '019428f3-a122-7b6b-9c8e-93b7410a6426'
const cwd = '/Volumes/Video (works)/2'
const folder = '%2FVolumes%2FVideo%20%28works%29%2F2'
const stamp = '2026-04-05T18:00:00Z'
const summary = { info: { id, cwd }, num_messages: 4, updated_at: stamp, session_summary: 'First scene', generated_title: 'Editing a trailer' }
const update = (update: object, sessionId = id, method = 'session/update'): string => JSON.stringify({ timestamp: 1234, method, params: { sessionId, update } }) + '\n'
const prompt = update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Try a slow zoom' } })
const reply = update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done 👀' } })
const stop = update({ sessionUpdate: 'turn_completed', stop_reason: 'end_turn' }, id, '_x.ai/session/update')
let home: string
let dir: string
let updates: string
let monitor: ReturnType<typeof watchGrok> | undefined
let hooks: HookInput[]
let titles: string[]
const watch = (options: Partial<Parameters<typeof watchGrok>[0]> = {}): void => {
  monitor = watchGrok({ home, id, cwd, onHook: event => hooks.push(event), onTitle: title => titles.push(title), ...options })
}
const pause = async (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 3500
  while (!check() && Date.now() < end) await pause(30)
  expect(check()).toBe(true)
}
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'grok-test-'))
  dir = join(home, 'sessions', folder, id)
  updates = join(dir, 'updates.jsonl')
  hooks = []
  titles = []
  await mkdir(dir, { recursive: true })
})
afterEach(async () => {
  monitor?.close()
  monitor = undefined
  await rm(home, { recursive: true, force: true })
})

describe('Grok sessions', () => {
  it('uses Grok metadata and the first prompt, newest first, for the selected account only', async () => {
    await writeFile(join(dir, 'summary.json'), JSON.stringify(summary))
    await writeFile(updates, prompt)
    const next = join(home, 'sessions', folder, other)
    await mkdir(next)
    await writeFile(join(next, 'summary.json'), JSON.stringify({ ...summary, info: { id: other, cwd }, generated_title: null, updated_at: '2026-05-03T18:00:00Z' }))
    expect(await listGrok(home)).toMatchObject([
      { claudeId: other, cwd, title: 'First scene', firstPrompt: null },
      { claudeId: id, cwd, title: 'Editing a trailer', firstPrompt: 'Try a slow zoom', lastAt: Date.parse(stamp) }
    ])
    expect(await listGrok(join(home, 'missing'))).toEqual([])
  })

  it('rejects symlinked, damaged, unused, hidden, headless, mismatched and oversized summaries', async () => {
    const file = join(dir, 'summary.json')
    for (const change of [
      { hidden: true }, { session_kind: 'subagent' }, { session_kind: 'headless' },
      { info: { cwd, id: other } }, { info: { cwd: '/elsewhere', id } }, { info: null },
      { generated_title: null, session_summary: '', num_messages: 0 }, { generated_title: 'a'.repeat(400000) }
    ]) {
      await writeFile(file, JSON.stringify({ ...summary, ...change }))
      expect(await listGrok(home)).toEqual([])
    }
    await writeFile(file, 'broken')
    expect(await listGrok(home)).toEqual([])
    const outside = join(home, 'elsewhere')
    await rename(file, outside)
    await writeFile(outside, JSON.stringify(summary))
    await symlink(outside, file)
    expect(await listGrok(home)).toEqual([])
    expect(await listGrok('')).toEqual([])
  })

  it('reads only the exact long-workspace marker and session', async () => {
    const long = '/data/' + 'c'.repeat(270)
    const group = join(home, 'sessions', 'workspace-9f24bd390e12bcca')
    await mkdir(group)
    await writeFile(join(group, '.cwd'), long)
    await rename(dir, join(group, id))
    dir = join(group, id)
    await writeFile(join(dir, 'summary.json'), JSON.stringify({ ...summary, info: { id, cwd: long } }))
    await writeFile(join(dir, 'updates.jsonl'), prompt)
    expect(await listGrok(home)).toMatchObject([{ claudeId: id, cwd: long }])
    watch({ cwd: long })
    await until(() => hooks.length === 1)
    expect(hooks[0]?.prompt).toBe('Try a slow zoom')
  })

  it('follows appended updates and image reads, buffers split UTF-8 and ignores foreign IDs and hidden prompts', async () => {
    watch()
    await writeFile(join(dir, 'summary.json'), JSON.stringify(summary))
    const image = update({ sessionUpdate: 'tool_call', toolCallId: 't', title: 'Read frame', kind: 'read', locations: [{ path: '/project/frame.png' }] })
    const hidden = update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'internal' }, _meta: { hostTurn: true } })
    const wrong = update({ sessionUpdate: 'turn_completed' }, other)
    const partial = Buffer.from(reply)
    const split = partial.indexOf('👀') + 2
    await writeFile(updates, Buffer.concat([Buffer.from('bad json\n' + hidden + prompt + wrong + image), partial.subarray(0, split)]))
    await until(() => hooks.length >= 2 && titles.length > 0)
    expect(hooks).toMatchObject([
      { hook_event_name: 'UserPromptSubmit', prompt: 'Try a slow zoom' },
      { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/project/frame.png' } }
    ])
    await appendFile(updates, Buffer.concat([partial.subarray(split), Buffer.from(stop)]))
    await until(() => hooks.length === 3)
    expect(hooks[2]).toMatchObject({ hook_event_name: 'Stop', last_assistant_message: 'Done 👀' })
    monitor?.close()
    await appendFile(updates, prompt)
    await pause(900)
    expect(hooks).toHaveLength(3)
    expect(titles).toEqual(['Editing a trailer'])
  })

  it('does not replay old turns on resume, catches renamed summaries and skips a giant line', async () => {
    await writeFile(updates, prompt + reply + stop)
    await writeFile(join(dir, 'summary.json'), JSON.stringify(summary))
    watch({ resume: true })
    await until(() => titles.length > 0)
    await writeFile(join(dir, 'summary.json'), JSON.stringify({ ...summary, generated_title: 'Trailer title v2' }))
    await appendFile(updates, 'x'.repeat(2_000_000) + '\n' + prompt + update({ sessionUpdate: 'turn_completed', stop_reason: 'error' }, id, '_x.ai/session/update'))
    await until(() => hooks.length >= 2 && titles.length > 1)
    expect(hooks.map(x => x.hook_event_name)).toEqual(['UserPromptSubmit', 'StopFailure'])
    expect(titles).toEqual(['Editing a trailer', 'Trailer title v2'])
  })

  it('ignores path traversal and symlinked transcripts', async () => {
    await writeFile(join(home, 'outside'), prompt)
    await symlink(join(home, 'outside'), updates)
    await writeFile(join(dir, 'summary.json'), JSON.stringify(summary))
    watch()
    await until(() => titles.length > 0)
    monitor?.close()
    watch({ id: '../' + id })
    await pause(850)
    expect(hooks).toHaveLength(0)
    expect(titles).toHaveLength(1)
    expect(await listGrok(home)).toMatchObject([{ firstPrompt: null }])
  })
})
