// The Codex PTY stays in charge of authentication, approvals and the conversation. The observer
// below reads metadata from the matching profile only, and never resumes or creates a thread.
import { isAbsolute, normalize } from 'node:path'
import { cleanPrompt } from '../shared/transcript'
import type { HistoryEntry, HookInput } from '../shared/types'
import type { Title, Usage } from './codex-events'
import { itemHooks, readTitle, UUID, weeklyLimit } from './codex-events'
import type { CodexProfile, Reader, Row } from './codex-io'
import { acquire, row, rows } from './codex-io'

type Entry = Omit<HistoryEntry, 'name'> & { readonly provider: 'codex' }
export interface CodexWatchOptions extends CodexProfile {
  readonly cwd: string
  readonly resume?: string
  readonly onThread: (thread: { readonly id: string; readonly firstPrompt: string | null; readonly title: string | null }) => void
  /** The terminal changed conversations. A new one may have no saved metadata yet. */
  readonly onUnlink?: () => void
  readonly onHook: (input: HookInput, replay?: boolean, confirmed?: boolean) => void
  readonly onUsage: (usage: Usage) => void
}

export interface CodexWatcher {
  readonly data: (chunk: string) => void
  readonly close: () => void
}

const LIST = { modelProviders: [], sortKey: 'updated_at', useStateDbOnly: true, currentAccountOnly: true }
const txt = (text: unknown) => typeof text === 'string' ? cleanPrompt(text.slice(0, 4096)) : null

function asEntry({id, cwd, name, preview, updatedAt, ephemeral, source}: Row): Entry | null {
  if (typeof id !== 'string' || !UUID.test(id) || ephemeral === true) return null
  if (source != null && source !== 'cli' && source !== 'vscode' && source !== 'appServer') return null
  if (typeof cwd !== 'string' || !isAbsolute(cwd) || cwd.includes('\0')) return null
  if (typeof updatedAt !== 'number' || updatedAt <= 0 || !Number.isSafeInteger(updatedAt * 1000)) return null
  return { claudeId: id.toLowerCase(), provider: 'codex', cwd, title: txt(name), firstPrompt: txt(preview), lastAt: updatedAt * 1000 }
}

async function history(profile: CodexProfile): Promise<Entry[]> {
  const reader = await acquire(profile)
  if (!reader) return []
  const found = new Map<string, Entry>()
  try {
    // Interactive threads only (the app-server default). Bound both page count and response size.
    let cursor: string | null = null
    for (let page = 0; page < 12; page++) {
      const result = await reader.request('thread/list', { ...LIST, cursor, limit: 100 })
      for (const item of rows(result?.data).slice(0, 100)) {
        const entry = asEntry(item)
        if (entry && (entry.title || entry.firstPrompt)) found.set(entry.claudeId, entry)
      }
      if (typeof result?.nextCursor !== 'string' || !result.nextCursor || result.nextCursor === cursor) break
      cursor = result.nextCursor
    }
    return [...found.values()].sort((a,b) => b.lastAt - a.lastAt)
  } finally { reader.release() }
}

const listing = new Map<string, Promise<Entry[]>>()

/** Called on demand. Concurrent requests are coalesced, never polled or cached between profiles. */
export function listCodex(profile: CodexProfile): Promise<Entry[]> {
  const key = JSON.stringify([profile.home, profile.command])
  const pending = listing.get(key)
  if (pending) return pending
  const request = history(profile).catch(() => []).finally(() => listing.delete(key))
  listing.set(key, request)
  return request
}

export function sameFolder(a: string, b: string): boolean {
  const standard = (path: string) => normalize(path).replace(/\/$/, '').replace(/^\/private\/(tmp|var)\//, '/$1/')
  return standard(a) === standard(b)
}

export async function lookup(reader: Reader, prefix: string, cwd: string): Promise<Entry | null> {
  if (UUID.test(prefix)) {
    const result = await reader.request('thread/read', { threadId: prefix })
    const entry = asEntry(row(result?.thread))
    return entry && entry.claudeId === prefix && sameFolder(cwd, entry.cwd) ? entry : null
  }
  const result = await reader.request('thread/list', { ...LIST, cwd, limit: 48 })
  const matches = rows(result?.data).map(asEntry).filter((e): e is Entry =>
    e !== null && sameFolder(cwd, e.cwd) && e.claudeId.startsWith(prefix))
  return matches.length === 1 ? matches[0] ?? null : null
}

/** New paginated history and older stores differ. Read only the newest few items or one turn. */
async function recent(reader: Reader, threadId: string): Promise<Row[]> {
  const page = await reader.request('thread/items/list', { threadId, limit: 24, sortDirection: 'desc' })
  if (Array.isArray(page?.data)) return rows(page.data).slice(0, 24).reverse()
  const turns = await reader.request('thread/turns/list', { threadId, limit: 1, sortDirection:'desc', itemsView:'full' })
  const turn = rows(turns?.data)[0]
  const items: unknown = Array.isArray(turn?.items) ? turn.items.slice(-24) : []
  return rows(items).map(item => ({ turnId: turn?.id, item }))
}

const lastCheck = new Map<string, number>()

/** A PTY title can prompt a usage check, but cannot supply a percentage or an account identity. */
async function checkUsage(profile: CodexProfile): Promise<Usage | null> {
  const {home} = profile
  const now = Date.now()
  if (now - (lastCheck.get(home) ?? 0) < 30_000) return null
  for (const [key, at] of lastCheck) if (now - at >= 30_000) lastCheck.delete(key)
  lastCheck.set(home, now)
  const reader = await acquire(profile)
  if (!reader) return null
  try { return weeklyLimit(await reader.request('account/rateLimits/read', {})) }
  finally { reader.release() }
}

export function watchCodex(options: CodexWatchOptions): CodexWatcher {
  const { cwd, resume, onThread, onHook, onUsage } = options
  let closed = false
  let prefix = resume && UUID.test(resume) ? resume.toLowerCase() : ''
  let state: Title['state'] = 'ready'
  let entry: Entry | null = null
  let generation = 0
  let pendingTitle = ''
  let timer: NodeJS.Timeout | undefined
  let running = false
  let again = false
  let reader: Reader | null = null
  let answer: string | undefined
  let completing = false
  let lastItems = 0
  let misses = 0
  const seen = new Set<string>()

  function release(): void {
    reader?.release()
    reader = null
  }

  function activity(items: Row[], replay: boolean): void {
    for (const { item: raw, turnId } of items) {
      const item = row(raw)
      if (typeof item.id !== 'string' || !item.id || item.id.length > 256 || typeof turnId !== 'string' || turnId.length > 256) continue
      if ((item.type === 'mcpToolCall' || item.type === 'imageGeneration' || item.type === 'dynamicToolCall') && item.status === 'inProgress') continue
      const key = turnId + '/' + item.id
      if (seen.has(key)) continue
      seen.add(key)
      if (seen.size > 256) seen.delete(seen.values().next().value as string)
      if (!replay && item.type === 'userMessage') answer = undefined
      if (!replay && item.type === 'agentMessage' && item.phase !== 'commentary' && typeof item.text === 'string') {
        answer = item.text.slice(0, 16_384)
      }
      const confirmed = item.type === 'userMessage' || item.type === 'imageView' || item.type === 'imageGeneration'
      for (const hook of itemHooks(item, cwd)) onHook(hook, replay, confirmed && item.status !== 'failed' && item.status !== 'inProgress')
    }
  }

  async function refresh(): Promise<void> {
    if (closed || !prefix) return
    if (running) { again = true; return }
    running = true
    const version = generation
    const current = () => !closed && generation === version
    const replay = state === 'ready' && !completing
    try {
      if (reader?.stopped()) release()
      reader ??= await acquire(options)
      if (!reader || !current()) return
      let match = await lookup(reader, entry?.claudeId ?? prefix, cwd)
      if (!match && current() && completing && !entry && !reader.stopped()) {
        // A fast first turn can finish before Codex writes its first entry to the local index.
        await new Promise(resolve => setTimeout(resolve, 350))
        if (!current() || !reader) return
        match = await lookup(reader, prefix, cwd)
      }
      if (!current()) return
      if (!match) { misses++; return }
      misses = 0
      const changed = match.lastAt !== entry?.lastAt
      if (entry?.claudeId !== match.claudeId || entry.firstPrompt !== match.firstPrompt || entry.title !== match.title) {
        onThread({ id: match.claudeId, firstPrompt: match.firstPrompt, title: match.title })
      }
      entry = match
      // A network-backed rate-limit request must not delay the local activity or finished alert.
      if (!replay) void checkUsage(options).then(update => {
        if (!closed && update && entry?.claudeId === match.claudeId) onUsage(update)
      }).catch(() => undefined)
      // Most polls see the same thread. Still refresh periodically for stores that update the
      // index late, and always fetch at the end of a turn, even within the same clock second.
      if (!changed && !completing && Date.now() - lastItems < 12_000) return
      const items = await recent(reader, match.claudeId)
      if (current()) {
        lastItems = Date.now()
        activity(items, replay)
      }
    } catch {
      // The CLI or the profile may have disappeared. The interactive terminal is still usable.
      release()
    } finally {
      running = false
      if (current() && completing) {
        completing = false
        onHook({ hook_event_name: 'Stop', last_assistant_message: answer })
        answer = undefined
      }
      if (!closed && again) {
        again = false
        void refresh()
      } else if (!closed && state === 'working') {
        timer = setTimeout(() => void refresh(), 2500 * Math.min(6, Math.max(1, misses)))
        timer.unref()
      } else release()
    }
  }

  function observe(title: Title): void {
    const previous = entry?.claudeId ?? prefix
    if (!previous) prefix = title.prefix
    else if (!previous.startsWith(title.prefix) && !title.prefix.startsWith(previous)) {
      // /new and /resume can change the title without a turn. Invalidate an outstanding lookup
      // before starting a replay, and unlink even if the new thread isn't indexed yet.
      generation++
      clearTimeout(timer)
      prefix = title.prefix
      entry = null
      answer = undefined
      completing = false
      misses = 0
      lastItems = 0
      seen.clear()
      state = 'ready'
      options.onUnlink?.()
      if (closed) return
      if (title.state === 'ready') return void refresh()
    }
    if (state === title.state) return
    generation++
    clearTimeout(timer)
    state = title.state
    completing = state === 'ready'
    if (state === 'working') onHook({ hook_event_name: 'UserPromptSubmit' })
    if (state === 'ask') onHook({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Codex needs your input' })
    void refresh()
  }

  if (prefix) void refresh()
  return {
    data(chunk: string): void {
      if (closed) return
      // Bound partial OSC sequences, including a split ESC, OSC introducer or terminator.
      const data = pendingTitle + chunk
      const re = /\x1b\][02];([^\x1b\x07]{1,480})(?:\x07|\x1b\\)/g
      let consumed = 0
      for (const match of data.matchAll(re)) {
        const title = readTitle(match[1] ?? '')
        if (title) observe(title)
        consumed = match.index + match[0].length
      }
      const last = data.lastIndexOf('\x1b]')
      pendingTitle = last >= consumed && data.length - last < 500 ? data.slice(last) : data.endsWith('\x1b') ? '\x1b' : ''
    },
    close(): void {
      closed = true
      clearTimeout(timer)
      release()
      seen.clear()
    }
  }
}
