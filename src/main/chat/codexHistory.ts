import type { ChatMessage } from '../../shared/chat'
import { lookup } from '../codex'
import { acquire, row } from '../codex-io'
import type { Row } from '../codex-io'
import { assistantProgram } from '../providerLaunch'
import { codexAction } from './actions'
import { message, parts } from './messages'
import { Conversation, recordedTime } from './work'
import type { Action } from './work'

interface Item {
  readonly turn: string
  readonly message?: ChatMessage
  readonly action?: Action
}

function project(turn: string, id: string, item: Row, entry: Row, cwd: string): Item {
  const at = recordedTime(entry.startedAtMs) ?? recordedTime(entry.completedAtMs)
  if (item.type === 'userMessage') return {turn,message:message(id,'user',parts(item.content),at) ?? undefined}
  if (item.type === 'agentMessage' && typeof item.text === 'string' &&
      (item.phase == null || item.phase === 'final_answer' || item.phase === 'finalAnswer')) {
    return {turn,message:message(id,'assistant',item.text,recordedTime(entry.completedAtMs) ?? at) ?? undefined}
  }
  return {turn,action:codexAction(cwd,item,at)}
}

function chronological(items: Item[]): ChatMessage[] {
  const log = new Conversation()
  let previous = ''
  for (const {turn,message,action} of items.reverse()) {
    if (turn !== previous) log.finish()
    previous = turn
    if (message?.role === 'user') log.start(message)
    else if (message) log.finish(message)
    if (action) {
      log.add(action.step)
      for (const file of action.files ?? []) log.edit(file)
    }
  }
  return log.read()
}

// Pages arrive newest first. Project each item immediately so no raw outputs survive a page.
export async function codexChat(home: string, threadId: string, cwd: string): Promise<ChatMessage[] | null> {
  const reader = await acquire({ home, command: assistantProgram('codex') })
  if (!reader) return null
  try {
    if (!await lookup(reader,threadId,cwd)) return null
    const found = new Map<string,Item>()
    const seen = new Set<string>()
    let cursor: string | null = null
    let turns = false
    let messages = 0
    let total = 0
    const full = () => messages >= 80 || total >= 256 * 1024 || found.size >= 2048
    function add(turn: unknown, raw: unknown, entry: Row): void {
      const item = row(raw)
      if (item.threadId !== undefined && item.threadId !== threadId) return
      if (typeof turn !== 'string' || !turn || turn.length > 256 ||
          typeof item.id !== 'string' || !item.id || item.id.length > 256) return
      const id = turn+'/'+item.id
      if (found.has(id)) return
      const record = project(turn,id,item,entry,cwd)
      if (record.message) {
        messages++
        total += record.message.text.length
      }
      if (record.message || record.action) found.set(id,record)
    }
    for (let page = 0; page < 12; page++) {
      const options = { threadId,cursor,sortDirection:'desc' }
      let result: Row | null = null
      if (!turns) {
        result = await reader.request('thread/items/list',{...options,limit:32})
        if (page === 0 && !Array.isArray(result?.data)) turns = true
      }
      if (turns) result = await reader.request('thread/turns/list',{...options,limit:4,itemsView:'full'})
      if (!Array.isArray(result?.data)) return found.size ? chronological([...found.values()]) : null
      for (const raw of result.data.slice(0,2048)) {
        const entry = row(raw)
        if (entry.threadId !== undefined && entry.threadId !== threadId) continue
        if (!turns) add(entry.turnId,entry.item,entry)
        else if (Array.isArray(entry.items)) {
          const oldest = Math.max(0,entry.items.length-2048)
          const times = {
            startedAtMs:typeof entry.startedAt === 'number' ? entry.startedAt*1000 : undefined,
            completedAtMs:typeof entry.completedAt === 'number' ? entry.completedAt*1000 : undefined
          }
          for (let i=entry.items.length-1; i>=oldest && !full(); i--) add(entry.id,entry.items[i],times)
        }
        if (full()) break
      }
      const next = result.nextCursor
      if (full() || typeof next !== 'string' || !next || next.length > 4096 || seen.has(next)) break
      seen.add(next)
      cursor = next
    }
    return chronological([...found.values()])
  } finally {
    reader.release()
  }
}
