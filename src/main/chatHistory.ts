// A read-only view of the native conversation. A tab ID, cwd or a terminal title alone is
// never a conversation ID. No terminal scrollback, tool payloads or provider objects reach IPC.
import { lstat, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { ChatMessage } from '../shared/chat'
import { promptOf } from '../shared/transcript'
import type { LiveSession } from '../shared/types'
import { sameFolder } from './codex'
import { UUID } from './codex-events'
import { row, rows } from './codex-io'
import type { Row } from './codex-io'
import { directory, groupFor as grokGroup, metadata as grokMetadata, read as readRegularFile } from './grok'
import { chunk as grokText, event as grokEvent } from './grokUpdates'
import { profileHome } from './profiles'
import { codexChat } from './chat/codexHistory'
import { message, parts } from './chat/messages'
import { Conversation, narration, recordedTime } from './chat/work'
import { claudeStep, grokStep, statusOf } from './chat/actions'
import { claudeChange, projectPath } from './chat/changes'

const MAX_MESSAGES = 80
const MAX_TOTAL = 256 * 1024
const MAX_TAIL = 2 * 1024 * 1024
const MAX_LINE = 512 * 1024

// Refuse links further up a profile's path too. macOS aliases /var and /tmp under /private.
const directPath = async (path: string) => sameFolder(path.normalize(), (await realpath(path)).normalize())

type Lines = Iterable<readonly [string, string]>

// Byte offsets are stable message keys when new records are appended or the tail moves forward.
function* lines(data: Buffer, offset: number): Lines {
  let start = 0
  if (offset > 0) {
    start = data.indexOf(10) + 1
    if (!start) return
  }
  while (start < data.length) {
    const next = data.indexOf(10, start)
    const end = next === -1 ? data.length : next
    if (end > start && end - start <= MAX_LINE) yield [String(offset + start), data.toString('utf8', start, end)]
    start = end + 1
  }
}

async function tail(file: string): Promise<Lines> {
  const info = await lstat(file)
  if (!info.isFile() || !await directPath(file)) return []
  const offset = Math.max(0, info.size - MAX_TAIL)
  return lines(await readRegularFile(file, MAX_TAIL, offset), offset)
}

// Claude may shorten or hash the folder name. Remember only a path, never the conversation,
// and recheck each directory and file on every read, including reads after a /clear.
let previous: { readonly root: string; readonly id: string; readonly cwd: string; readonly dir: string } | undefined

async function claudeFile(home: string, id: string, cwd: string): Promise<string | null> {
  const root = join(home, 'projects')
  if (!await directory(root)) return null
  const filename = id + '.jsonl'
  const direct = join(root, cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  const tryDir = previous?.root === root && previous.id === id && previous.cwd === cwd ? previous.dir : direct
  if (await directory(tryDir) && await lstat(join(tryDir, filename)).then(s => s.isFile(), () => false)) {
    return join(tryDir, filename)
  }
  let count = 0
  for await (const folder of await opendir(root)) {
    if (++count > 4096) break
    if (!folder.isDirectory()) continue
    const dir = join(root, folder.name)
    if (dir === tryDir) continue
    const path = join(dir, filename)
    if (!await lstat(path).then(s => s.isFile(), () => false)) continue
    previous = { root, id, cwd, dir }
    return path
  }
  return null
}

function claudeChat(input: Lines, id: string, cwd: string): ChatMessage[] {
  const log = new Conversation()
  let verified = false
  let pending: ChatMessage | undefined
  let response: unknown
  function flush(asNote = false): void {
    if (!pending) return
    if (asNote) log.add(narration(pending.text,pending.at))
    else log.finish(pending)
    pending = undefined
  }
  for (const [key, raw] of input) {
    if (!raw.includes('"message"')) continue
    let line: Row
    try { line = row(JSON.parse(raw)) } catch { continue }
    const role = line.type
    if (role !== 'user' && role !== 'assistant') continue
    if (line.sessionId !== undefined && line.sessionId !== id) continue
    if (line.cwd !== undefined) verified = typeof line.cwd === 'string' && sameFolder(cwd, line.cwd)
    if (!verified || line.isMeta || line.isSidechain || line.agentId || line.agent_id || line.isCompactSummary ||
        line.isApiErrorMessage || (typeof line.entrypoint === 'string' && line.entrypoint.startsWith('sdk'))) continue
    const body = row(line.message)
    if (body.role !== undefined && body.role !== role) continue
    const content = rows(body.content)
    const value = typeof body.content === 'string' ? body.content : parts(body.content)
    const visible = message(key,role,value,line.timestamp)
    if (role === 'user') {
      const results = content.filter(p => p.type === 'tool_result')
      for (const result of results) {
        if (typeof result.tool_use_id !== 'string') continue
        const step = log.result(result.tool_use_id,result.is_error ? 'failed' : 'completed')
        if (step?.kind === 'edit' && step.status === 'running' && !result.is_error && step.text !== 'a file') {
          const meta = results.length === 1 ? row(line.toolUseResult) : {}
          const actual = meta.filePath ?? meta.file_path
          if (actual === undefined || projectPath(cwd,actual) === step.text) log.edit(claudeChange(step.text,meta))
        }
      }
      if (!visible || !promptOf(line) || /^\[Request interrupted by user(?: for tool use)?\]$/.test(value.trim())) continue
      flush()
      log.start(visible)
      continue
    }
    // A tool may share a text block or arrive on the next line. Never expose its payload.
    const calls = content.filter(p => p.type === 'tool_use')
    if (body.stop_reason === 'tool_use' || calls.length) {
      flush(response === body.id)
      if (visible) log.add(narration(visible.text,visible.at))
      const at = recordedTime(typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : undefined)
      for (const call of calls) {
        const step = claudeStep(cwd,call,at)
        if (step) log.add(step,typeof call.id === 'string' ? call.id : undefined)
      }
    } else if (visible) {
      if (pending && typeof body.id === 'string' && response === body.id) {
        pending = message(pending.id,'assistant',pending.text+'\n'+visible.text,visible.at ?? pending.at) ?? visible
      } else {
        flush()
        pending = visible
        response = body.id
      }
      if (body.stop_reason === 'end_turn') flush()
    }
  }
  flush()
  return log.read()
}

async function grokChat(home: string, id: string, cwd: string, firstTurn: boolean): Promise<ChatMessage[] | null> {
  const root = join(home, 'sessions')
  if (!await directory(root)) return null
  const group = await grokGroup(root, cwd)
  if (!group || !await directory(group)) return null
  const dir = join(group, id)
  if (!await directory(dir)) return null
  // The first prompt can precede summary.json. The group, directory and each update must
  // still match. An existing summary must pass the provider's visibility and identity checks.
  const summary = await lstat(join(dir, 'summary.json')).catch((error: NodeJS.ErrnoException) => {
    if (firstTurn && error.code === 'ENOENT') return null
    throw error
  })
  if (summary && !await grokMetadata(dir, id, cwd, summary)) return null
  const log = new Conversation()
  let role: ChatMessage['role'] = 'user'
  let visibleTurn = false
  let key = ''
  let value = ''
  function flush(): void {
    const visible = message(key, role, value)
    if (visible?.role === 'user') log.start(visible)
    else if (visible) log.finish(visible)
    value = ''
  }
  for (const [offset, raw] of await tail(join(dir, 'updates.jsonl'))) {
    const update = grokEvent(raw, id)
    if (!update) continue
    switch (update.sessionUpdate) {
      case 'user_message_chunk':
      case 'agent_message_chunk': {
        const part = grokText(update)
        if (!part) break
        const next = update.sessionUpdate === 'user_message_chunk' ? 'user' : 'assistant'
        if (next === 'user') visibleTurn = true
        else if (!visibleTurn) break
        if (next !== role) flush()
        role = next
        if (!value) key = offset
        value += part
        break
      }
      case 'tool_call':
      case 'tool_call_update': {
        if (!visibleTurn) break
        const call = typeof update.toolCallId === 'string' ? update.toolCallId : undefined
        if (call && log.result(call,statusOf(update.status))) break
        if (update.status === 'pending' && update.kind === 'other') break
        if (role === 'user') flush()
        else if (value.trim()) log.add(narration(value))
        value = ''
        if (update.kind) log.add(grokStep(cwd,update),call)
        break
      }
      case 'turn_completed':
        // A hidden host turn can still emit a durable completion. Never replay that result.
        if (!visibleTurn) break
        visibleTurn = false
        if (role === 'user') flush()
        role = 'assistant'
        if (!value) key = offset
        if (typeof update.agent_result === 'string' && update.agent_result.trim()) value = update.agent_result
        if (update.stop_reason === 'error') value = ''
        flush()
        break
    }
  }
  flush()
  const result = log.read()
  return result.length ? result : null
}

async function load(home: string, session: LiveSession, firstTurn: boolean): Promise<ChatMessage[] | null> {
  const { claudeId: id, cwd, provider = 'claude' } = session
  if (!await directory(home) || !await directPath(home)) return null
  if (provider === 'codex') return codexChat(home, id.toLowerCase(), cwd)
  if (provider === 'grok') return grokChat(home, id, cwd, firstTurn)
  const file = await claudeFile(home, id, cwd)
  return file ? claudeChat(await tail(file), id, cwd) : null
}

const pending = new Map<string, Promise<ChatMessage[] | null>>()

/** Caller supplies the host's current session, never a path, account or thread from the renderer. */
export async function readChat(appHome: string, session: LiveSession): Promise<readonly ChatMessage[] | null> {
  const { provider = 'claude', profileId = provider, claudeId, cwd } = session
  const empty = !session.linked && !session.firstPrompt && !session.title ? [] : null
  try {
    if (!isAbsolute(appHome) || !UUID.test(claudeId) || !isAbsolute(cwd) || cwd.includes('\0')) return null
    if (provider === 'codex' && session.linked !== true) return empty
    const home = profileHome(appHome, provider, profileId)
    const firstTurn = provider === 'grok' && session.linked === false && session.state === 'working'
    const key = JSON.stringify([provider, home, claudeId, cwd, firstTurn])
    const request = pending.get(key) ?? load(home, session, firstTurn).finally(() => pending.delete(key))
    pending.set(key, request)
    const messages = await request
    if (!messages?.length) return empty
    let total = 0
    let budget = 128 * 1024
    const recent: ChatMessage[] = []
    for (const item of messages.slice(-MAX_MESSAGES).reverse()) {
      total += item.text.length
      if (total > MAX_TOTAL) break
      if (item.work) {
        budget -= JSON.stringify(item.work).length
        if (budget < 0) {
          if (item.text) recent.push({...item,work:undefined})
          continue
        }
      }
      recent.push(item)
    }
    return recent.reverse()
  } catch {
    return empty
  }
}
