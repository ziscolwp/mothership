// Read-only Grok Build history, scoped to one CLI home. See Grok's "17-sessions.md" and
// https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-config/src/paths.rs
import { constants } from 'node:fs'
import type { Stats } from 'node:fs'
import { lstat, open, opendir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { cleanPrompt } from '../shared/transcript'
import type { HistoryEntry, HookInput } from '../shared/types'
import { firstGrokPrompt, GrokUpdates } from './grokUpdates'
import { mapLimit } from './transcripts'

type Entry = Omit<HistoryEntry, 'name'>
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const LONG_GROUP = /^[a-z0-9-]{1,40}-[0-9a-f]{16}$/i
const CHUNK = 256 * 1024
const stats = async (path: string): Promise<Stats | undefined> => lstat(path).catch(() => undefined)
export const directory = async (path: string): Promise<boolean> => (await stats(path))?.isDirectory() === true
const key = (s: Stats): string => [s.dev, s.ino, s.mtimeMs, s.size].join('/')

/** Refuse symbolic links and non-regular files, even if the CLI rewrites one mid-read. */
export async function read(path: string, size: number, offset = 0): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile()) return Buffer.alloc(0)
    const data = Buffer.alloc(Math.max(0, Math.min(size, info.size - offset)))
    const { bytesRead } = await handle.read(data, 0, data.length, offset)
    return data.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

async function folders(path: string, limit: number): Promise<string[]> {
  const list: string[] = []
  const dir = await opendir(path).catch(() => null)
  if (dir) {
    for await (const entry of dir) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) list.push(entry.name)
      if (list.length >= limit) break
    }
  }
  return list
}

async function groupCwd(root: string, group: string): Promise<string | null> {
  try {
    const cwd = LONG_GROUP.test(group)
      ? (await read(join(root, group, '.cwd'), 8192)).toString('utf8')
      : decodeURIComponent(group)
    return isAbsolute(cwd) && !cwd.includes('\0') ? cwd : null
  } catch {
    return null
  }
}

export async function groupFor(root: string, cwd: string): Promise<string | null> {
  // Rust urlencoding escapes five characters encodeURIComponent leaves alone.
  const encoded = encodeURIComponent(cwd).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase())
  if (encoded.length <= 255) return join(root, encoded)
  // A very long path is hashed by Grok. Match its recorded .cwd marker instead of guessing.
  for (const name of await folders(root, 1024)) {
    if (LONG_GROUP.test(name) && await groupCwd(root, name) === cwd) return join(root, name)
  }
  return null
}

const cached = new Map<string, { readonly stamp: string; readonly entry: Entry }>()

export async function metadata(dir: string, id: string, cwd: string, info: Stats): Promise<Entry | null> {
  if (!info.isFile() || info.size > CHUNK) return null
  const hit = cached.get(dir)
  if (hit?.stamp === key(info) && hit.entry.cwd === cwd) return hit.entry
  try {
    const raw = JSON.parse((await read(join(dir, 'summary.json'), info.size)).toString('utf8')) as Record<string, unknown>
    const session = raw.info as { id?: unknown; cwd?: unknown } | null
    if (session?.id !== id || session.cwd !== cwd || raw.hidden === true) return null
    if (typeof raw.session_kind === 'string' && /^(headless|subagent)/.test(raw.session_kind)) return null
    const titleOf = (v: unknown): string | null => typeof v === 'string' ? cleanPrompt(v, 160) : null
    const title = titleOf(raw.generated_title) ?? titleOf(raw.session_summary)
    if (!title && !(typeof raw.num_messages === 'number' && raw.num_messages > 0)) return null
    const time = typeof raw.updated_at === 'string' ? Date.parse(raw.updated_at) : NaN
    const previous = hit?.entry.cwd === cwd ? hit.entry.firstPrompt : null
    const head = previous ? null : await read(join(dir, 'updates.jsonl'), 32 * 1024).catch(() => null)
    const firstPrompt = previous ?? firstGrokPrompt(head?.toString('utf8') ?? '', id)
    const entry = { claudeId: id, cwd, title, firstPrompt, lastAt: Number.isFinite(time) ? time : info.mtimeMs }
    if (cached.size >= 2048) cached.delete(cached.keys().next().value as string)
    cached.set(dir, { stamp: key(info), entry })
    return entry
  } catch {
    // An incomplete or unsupported file must not prevent the other sessions from loading.
    return null
  }
}

/** Never descend into child session folders, and keep disk reads small even for long sessions. */
export async function listGrok(home: string): Promise<Entry[]> {
  const root = join(home, 'sessions')
  if (!isAbsolute(home) || !(await directory(home)) || !(await directory(root))) return []
  const found: { dir: string; id: string; cwd: string }[] = []
  for (const group of await folders(root, 1024)) {
    const cwd = await groupCwd(root, group)
    if (!cwd) continue
    const path = join(root, group)
    for (const id of await folders(path, 2048 - found.length)) {
      if (UUID.test(id)) found.push({ dir: join(path, id), id, cwd })
    }
    if (found.length >= 2048) break
  }
  const entries = await mapLimit(found, 4, async ({ dir, cwd, id }) => {
    const info = await stats(join(dir, 'summary.json'))
    return info ? metadata(dir, id, cwd, info) : null
  })
  return entries.filter((e): e is Entry => e !== null).sort((a, b) => b.lastAt - a.lastAt)
}

export interface GrokOptions {
  readonly home: string
  readonly id: string
  readonly cwd: string
  readonly resume?: boolean
  readonly onTitle: (title: string, firstPrompt: string | null) => void
  readonly onHook: (event: HookInput) => void
}

export function watchGrok({ home, id, cwd, resume, onTitle, onHook }: GrokOptions): { close(): void } {
  const root = join(home, 'sessions')
  let group: string | null = null
  let closed = false
  let timer: NodeJS.Timeout | undefined
  let stamp = ''
  let title: string | null = null
  let cursor = 0
  let inode: number | undefined
  let decoder = new GrokUpdates(id, onHook)
  const poll = async (): Promise<boolean> => {
    if (!await directory(home) || !await directory(root)) return false
    group ??= await groupFor(root, cwd)
    if (!group || !await directory(group)) return false
    const dir = join(group, id)
    if (!await directory(dir)) return false
    const path = join(dir, 'updates.jsonl')
    const info = await stats(path)
    if (info?.isFile()) {
      if ((inode === undefined && resume) || (inode !== undefined && (info.ino !== inode || info.size < cursor))) {
        // Resume or compaction replaces the transcript with historical events. Don't replay them.
        cursor = info.size
        decoder = new GrokUpdates(id, onHook)
      }
      inode = info.ino
    }
    const summary = await stats(join(dir, 'summary.json'))
    if (summary && stamp !== key(summary)) {
      const entry = await metadata(dir, id, cwd, summary)
      stamp = key(summary)
      const next = entry?.title ?? entry?.firstPrompt
      if (next && !closed && next !== title) {
        title = next
        onTitle(title, entry?.firstPrompt ?? null)
      }
    }
    if (!closed && info?.isFile() && info.size > cursor) {
      const data = await read(path, CHUNK, cursor)
      if (closed || !data.length) return false
      cursor += data.length
      decoder.push(data)
      return cursor < info.size
    }
    return false
  }
  const tick = async (): Promise<void> => {
    const more = await poll().catch(() => false)
    if (!closed) timer = setTimeout(() => void tick(), more ? 30 : 700).unref()
  }
  if (isAbsolute(home) && UUID.test(id) && isAbsolute(cwd)) void tick()
  return {
    close: () => {
      closed = true
      clearTimeout(timer)
    }
  }
}
