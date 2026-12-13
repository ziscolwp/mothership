import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { listCodex, watchCodex } from '../src/main/codex'
import { monitor as sessionMonitor } from '../src/main/sessionMonitor'
import type { HookInput, LiveSession } from '../src/shared/types'

const id = '019abcde-1234-78aa-8abc-0123456789af'
const other = '019abcdf-1234-78aa-8abc-0123456789af'
const cwd = '/volumes/work/project A'
const thread = { id, cwd, name: 'Cut', preview: 'Read these images\nOther details', updatedAt: 456 }
const title = (state: string, threadId = id) => `\x1b]0;⠇ codex | ${threadId.slice(0, 29)}... | ${state} | weekly 3% left\x07`

// An isolated executable fakes only the app-server boundary. Never run the installed provider.
async function fixture(responses: Record<string, unknown>) {
  const home = await mkdtemp(join(tmpdir(), 'mock codex-'))
  const command = join(home, 'codex-test.cjs')
  const calls = join(home, 'requests')
  const script = `#!${process.execPath}
const fs = require('node:fs')
if (process.argv[2] !== 'app-server' || process.env.CODEX_HOME !== ${JSON.stringify(home)}) process.exit(2)
if (process.env.OPENAI_API_KEY || process.env.CODEX_THREAD_ID || process.env.ANTHROPIC_API_KEY) process.exit(3)
const responses = ${JSON.stringify(responses)}
const lines = require('node:readline').createInterface({input: process.stdin})
lines.on('line', line => {
  fs.appendFileSync(${JSON.stringify(calls)}, line + '\\n')
  const {method, id, params} = JSON.parse(line)
  if (!id) return
  if (method === 'initialize') {
    console.log('ignored noise')
    console.log(JSON.stringify({id, result:{}}))
    return
  }
  const result = responses[method] ?? null
  if (result === 'exit') process.exit(1)
  if (result === 'oversize') { process.stdout.write('a'.repeat(22*1024*1024)); return }
  if (result?.delayOne) { delete result.delayOne; console.log(JSON.stringify({id, result:{data:[]}})); return }
  if (result?.wait) { setTimeout(() => console.log(JSON.stringify({id, result})), 350); return }
  const actual = Array.isArray(result) ? result[params.cursor ? 1 : 0] : result
  console.log(JSON.stringify(actual === null ? {id, error:{code:-1}} : {id, result: actual}))
})`
  await writeFile(command, script, { mode: 0o700 })
  const requests = async () => (await readFile(calls, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  return { home, command, requests }
}

function monitor(profile: {home: string; command: string}, resume?: string) {
  const events: HookInput[] = []
  const past: HookInput[] = []
  const onThread = vi.fn()
  const onUsage = vi.fn()
  const onUnlink = vi.fn()
  const watcher = watchCodex({ ...profile, cwd, resume, onThread, onUsage, onUnlink,
    onHook: (input, replay) => (replay ? past : events).push(input) })
  return { events, past, onThread, onUsage, onUnlink, ...watcher }
}

describe('Codex history', () => {
  it('connects a confirmed image, thread title and weekly usage to the tab', async () => {
    const resetsAt = Math.floor(Date.now()/1000)+3600
    const profile = await fixture({
      'thread/list':{data:[thread]}, 'thread/read':{thread},
      'thread/items/list':{data:[{turnId:'1', item:{id:'1',type:'imageGeneration',savedPath:'/tmp/cover.png'}}]},
      'account/rateLimits/read':{rateLimits:{secondary:{windowDurationMins:10080,usedPercent:71,resetsAt}}}
    })
    const onThread=vi.fn(), onUsage=vi.fn(), onHook=vi.fn()
    const active=sessionMonitor({...profile, session:{cwd,provider:'codex'} as LiveSession, onThread,onUsage,onHook,onUnlink:vi.fn()})!
    try {
      active.data!(title('Working'))
      await vi.waitFor(()=>expect(onUsage).toHaveBeenCalledWith({usedPercent:71,observedAt:expect.any(Number),resetsAt}),{timeout:6000})
      expect(onThread).toHaveBeenCalledWith(id,'Cut','Read these images')
      expect(onHook).toHaveBeenCalledWith(expect.objectContaining({tool_input:{file_path:'/tmp/cover.png'}}),false,true)
    } finally {active.close()}
  })
  it('pages through only interactive threads, ignores invalid metadata and never requests account data', async () => {
    const profile = await fixture({ 'thread/list': [
      { data: [thread, null, { ...thread, id: 'not-a-uuid' }, { ...thread, cwd: 'relative' }], nextCursor: 'more' },
      { data: [{ ...thread, id: other, updatedAt: 411, preview: '', name: 'Another' }], nextCursor: null }
    ] })
    vi.stubEnv('OPENAI_API_KEY', 'not-a-credential')
    vi.stubEnv('CODEX_THREAD_ID', 'parent')
    try {
      expect(await listCodex(profile)).toEqual([
        { claudeId: id, provider: 'codex', cwd, firstPrompt: 'Read these images', title: 'Cut', lastAt: 456000 },
        { claudeId: other, provider: 'codex', cwd, firstPrompt: null, title: 'Another', lastAt: 411000 }
      ])
    } finally { vi.unstubAllEnvs() }
    const calls = await profile.requests()
    expect(calls.map(r => r.method)).toEqual(['initialize','initialized','thread/list','thread/list'])
    expect(calls.filter(r => r.method === 'thread/list').every(r => r.params.currentAccountOnly)).toBe(true)
  })
  it('returns an empty list if the executable disappears, exits early or cannot serve requests', async () => {
    expect(await listCodex({home: '.', command: 'codex'})).toEqual([])
    const bad = await fixture({ 'thread/list': 'exit' })
    expect(await listCodex(bad)).toEqual([])
    expect(await listCodex({ ...bad, command: join(bad.home, 'missing') })).toEqual([])
    expect(await listCodex(await fixture({}))).toEqual([])
  })
  it('limits memory when the response has no newline', async () => {
    expect(await listCodex(await fixture({ 'thread/list': 'oversize' }))).toEqual([])
  })
})

describe('Codex PTY activity', () => {
  it('unlinks on a ready /resume and replays the new thread without a false completed turn', async () => {
    const profile = await fixture({
      'thread/read': {thread}, 'thread/list': {data:[thread, {...thread, id:other, name:'Alt'}]},
      'thread/items/list': {data:[{turnId:'same',item:{id:'still',type:'imageView',path:'shot.jpg'}}]}
    })
    const w = monitor(profile, id)
    try {
      await vi.waitFor(() => expect(w.past).toHaveLength(1), {timeout:3500})
      w.data(title('Ready'))
      expect(w.onUnlink).not.toHaveBeenCalled()
      w.data(title('Ready', other).repeat(2))
      expect(w.onUnlink).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(w.past).toHaveLength(2), {timeout:3500})
      expect(w.onThread.mock.calls.map(([t]) => t.id)).toEqual([id, other])
      expect(w.events).toEqual([])
      expect(w.onUsage).not.toHaveBeenCalled()
      expect((await profile.requests()).find(r => r.method === 'thread/list').params.currentAccountOnly).toBe(true)
    } finally { w.close() }
  })
  it('discards an outstanding metadata reply after /new and leaves an unsaved thread unlinked', async () => {
    const profile = await fixture({'thread/read': {wait:true,thread}, 'thread/list':{data:[thread]}})
    const w = monitor(profile, id)
    try {
      await vi.waitFor(async () => expect((await profile.requests()).some(r => r.method === 'thread/read')).toBe(true), {timeout:3500})
      w.data(title('Ready', other))
      expect(w.onUnlink).toHaveBeenCalledTimes(1)
      await vi.waitFor(async () => expect((await profile.requests()).some(r => r.method === 'thread/list')).toBe(true), {timeout:3500})
      expect(w.onThread).not.toHaveBeenCalled()
      expect(w.events).toEqual([])
      expect((await profile.requests()).some(r => r.method === 'thread/items/list')).toBe(false)
    } finally { w.close() }
  })
  it('tracks just this tab across split titles, reads images and real usage, and finishes once', async () => {
    const profile = await fixture({
      'thread/list': { data: [{...thread, id: other}, thread] },
      'thread/read': { thread },
      'thread/items/list': { data: [
        {turnId: 'one', item: { id: 'msg', type: 'agentMessage', text: 'Reviewed both.' }},
        {turnId: 'one', item: { id: 'gen', type: 'imageGeneration', savedPath: '/tmp/cover.png' }},
        {turnId: 'one', item: { id: 'image', type: 'imageView', path: 'frame.jpg' }}
      ] },
      'account/rateLimits/read': {rateLimits: { primary: {windowDurationMins:300, usedPercent: 2},
        secondary: {windowDurationMins:10080, usedPercent: 97, resetsAt: 2000000000} }}
    })
    const w = monitor(profile)
    try {
      w.data('Not an OSC ' + title('Working').slice(0, 12))
      w.data(title('Working').slice(12) + title('Thinking'))
      await vi.waitFor(() => expect(w.events.some(e => e.tool_input?.file_path === '/tmp/cover.png')).toBe(true), {timeout:3500})
      expect(w.onThread).toHaveBeenCalledWith({id, firstPrompt:'Read these images', title: 'Cut'})
      expect(w.events.filter(e => e.hook_event_name === 'UserPromptSubmit')).toHaveLength(1)
      expect(w.events.some(e => e.tool_input?.file_path === join(cwd, 'frame.jpg'))).toBe(true)
      expect(w.onUsage).toHaveBeenCalledWith({usedPercent:97, resetsAt:2000000000})
      w.data(title('Ready') + title('Ready'))
      await vi.waitFor(() => expect(w.events.at(-1)).toMatchObject({ hook_event_name: 'Stop', last_assistant_message: 'Reviewed both.' }))
      expect(w.events.filter(e => e.hook_event_name === 'PreToolUse')).toHaveLength(2)
      const calls = await profile.requests()
      expect(calls.find(c => c.method === 'thread/list').params.cwd).toBe(cwd)
      expect(calls.filter(c => c.params?.threadId).every(c => c.params.threadId === id)).toBe(true)
    } finally { w.close() }
  })
  it('matches neither a different folder nor an ambiguous shortened UUID', async () => {
    for (const data of [[{...thread,cwd:'/other'}], [thread,{...thread,id:id.slice(0,-1)+'0'}]]) {
      const profile = await fixture({'thread/list':{ data }})
      const w = monitor(profile)
      try {
        w.data(title('Working')+title('Ready'))
        await vi.waitFor(() => expect(w.events.some(e => e.hook_event_name === 'Stop')).toBe(true), {timeout:3500})
        expect(w.onThread).not.toHaveBeenCalled()
        expect((await profile.requests()).some(c => c.method === 'thread/items/list')).toBe(false)
        expect(w.onUsage).not.toHaveBeenCalled()
      } finally { w.close() }
    }
  })
  it('replays recent items on resume with legacy turn fallback, never firing another user notification', async () => {
    const profile = await fixture({ 'thread/read': {thread}, 'thread/turns/list': {
      data: [{ id:'turn', items:[{ id:'old', type:'imageView', path:'/tmp/still.png' }] }]
    } })
    const w = monitor(profile, id)
    try {
      await vi.waitFor(() => expect(w.past.at(-1)?.tool_input?.file_path).toBe('/tmp/still.png'), {timeout:3500})
      expect(w.events).toEqual([])
      expect(w.onUsage).not.toHaveBeenCalled()
      w.data('\x1b]2;[ ! ] Action Required | codex | ' + id + '\x1b\\')
      expect(w.events.at(-1)).toMatchObject({hook_event_name:'Notification'})
    } finally { w.close() }
  })
  it('ignores random terminal text, malformed control sequences and titles arriving after close', async () => {
    const profile = await fixture({})
    const w = monitor(profile)
    w.data('codex | '+id+' | Working\x07\x1b]0;'+ 'X'.repeat(9000))
    w.data('\x1b]2;codex | bogus | Working\x07')
    w.close()
    w.data(title('Working'))
    expect(w.events).toEqual([])
    expect(w.onThread).not.toHaveBeenCalled()
  })
})

describe('Codex account boundaries', () => {
  it('keeps identical thread IDs on different profiles isolated, sharing only overlapping requests in one profile', async () => {
    const one = await fixture({ 'thread/list': { data: [thread] } })
    const two = await fixture({ 'thread/list': { data: [{...thread, name:'Second'}] } })
    const [a,b,c] = await Promise.all([listCodex(one), listCodex(two), listCodex(one)])
    expect(a).toEqual(c)
    expect(a[0]?.title).toBe('Cut')
    expect(b[0]?.title).toBe('Second')
    expect((await one.requests()).filter(r => r.method === 'thread/list')).toHaveLength(1)
  })
  it('does not open history or rate-limit connections for an empty tab and ignores an old profile after close', async () => {
    const one = await fixture({ 'thread/list':{data:[thread]} })
    const w = monitor(one)
    w.data(title('Ready'))
    expect(w.onUnlink).not.toHaveBeenCalled()
    w.close()
    await expect(one.requests()).rejects.toThrow()
    const late = monitor(one, id)
    late.close()
    expect(late.events).toEqual([])
    expect(late.onThread).not.toHaveBeenCalled()
  })
  it('can recover if a new thread is saved just after its first turn finishes', async () => {
    const profile = await fixture({
      'thread/list': { delayOne: true, data: [thread] }, 'thread/items/list': { data: [] }
    })
    const w = monitor(profile)
    try {
      w.data(title('Working') + title('Ready'))
      await vi.waitFor(() => expect(w.events.at(-1)?.hook_event_name).toBe('Stop'), { timeout: 3500 })
      expect(w.onThread).toHaveBeenCalledWith({id, firstPrompt: 'Read these images', title: 'Cut'})
    } finally { w.close() }
  })
  it('ignores malformed thread entries even when the provider returns data for other session types', async () => {
    const profile = await fixture({ 'thread/list':{data:[
      {...thread,source:{subAgent:{}}}, {...thread,id:other,source:'exec'},
      {...thread,ephemeral:true}, {...thread,updatedAt:'yesterday'}
    ]} })
    expect(await listCodex(profile)).toEqual([])
  })
})

it('checks lightweight metadata between turns instead of repeatedly transferring the same images', async () => {
  const profile = await fixture({
    'thread/list': { data: [thread] }, 'thread/read': {thread},
    'thread/items/list': {data:[{turnId:'one',item:{id:'image',type:'imageView',path:'a.jpg'}}]}
  })
  const w = monitor(profile)
  try {
    w.data(title('Working').repeat(10))
    await vi.waitFor(() => expect(w.events.at(-1)?.tool_input?.file_path).toBe(join(cwd,'a.jpg')), {timeout:3500})
    w.data('\x1b]2;[ ! ] Action Required | codex | ' + id + '\x07')
    await vi.waitFor(async () => expect((await profile.requests()).some(r => r.method === 'thread/read')).toBe(true), {timeout:1200})
    expect((await profile.requests()).filter(r => r.method === 'thread/items/list')).toHaveLength(1)
  } finally { w.close() }
})
