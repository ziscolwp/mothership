// Reading the head and tail of Claude Code transcripts from disk, and the History list.

import { open, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { Head, Tail } from '../shared/transcript'
import { readHead, readTail, wholeLines } from '../shared/transcript'
import type { HistoryEntry } from '../shared/types'

const CHUNK = 512 * 1024
/** How far in from each end the app looks before giving up. */
const MAX_SCAN = 8 * 1024 * 1024
/**
 * How many transcripts History reads at once. Each can need up to 2 × MAX_SCAN of buffers and
 * strings; reading all of them together (2 533 files on 2026-11-25) ran the app out of memory.
 */
const READ_LIMIT = 8

/** `fn` over `items`, at most `limit` calls in flight, results in input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

async function readRange(path: string, start: number, length: number): Promise<string> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await file.read(buffer, 0, length, start)
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await file.close()
  }
}

/** The folder and first prompt, reading more of the start only while one is missing. */
export async function headOf(path: string, size: number): Promise<Head> {
  let length = Math.min(size, CHUNK)
  for (;;) {
    const head = readHead(wholeLines(await readRange(path, 0, length), true, length >= size))
    if ((head.cwd !== null && head.firstPrompt !== null) || length >= Math.min(size, MAX_SCAN)) return head
    length = Math.min(size, length * 4, MAX_SCAN)
  }
}

/** The latest titles and time, reading further back only while no title turns up. */
export async function tailOf(path: string, size: number): Promise<Tail> {
  let length = Math.min(size, CHUNK * 2)
  for (;;) {
    const start = size - length
    const tail = readTail(wholeLines(await readRange(path, start, length), start === 0, true))
    if (tail.customTitle !== null || tail.aiTitle !== null || length >= Math.min(size, MAX_SCAN)) return tail
    length = Math.min(size, length * 4, MAX_SCAN)
  }
}

/** Claude Code's title for a live session's transcript (your /rename first). */
export async function titleOf(transcript: string): Promise<string | null> {
  try {
    const { size } = await stat(transcript)
    const tail = await tailOf(transcript, size)
    return tail.customTitle ?? tail.aiTitle
  } catch {
    return null
  }
}

interface Cached {
  readonly mtimeMs: number
  readonly size: number
  readonly entry: Omit<HistoryEntry, 'name'> | null
}

/** Every conversation in the transcripts folder, newest first. Unchanged files are not read again. */
/** A Claude Code session id: letters, digits and dashes only (it becomes a file name). */
export const isSessionId = (id: string): boolean => /^[A-Za-z0-9-]{8,64}$/.test(id)

/**
 * A conversation's files in Claude Code's transcripts: `<project folder>/<id>.jsonl`, and the
 * `<id>/` folder beside it when there is one (its subagents' and tools' files).
 */
export async function conversationFiles(dir: string, claudeId: string): Promise<string[]> {
  if (!isSessionId(claudeId)) return []
  const found: string[] = []
  const folders = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    for (const name of [`${claudeId}.jsonl`, claudeId]) {
      const path = join(dir, folder.name, name)
      if (await stat(path).then(() => true, () => false)) found.push(path)
    }
  }
  return found
}

export class History {
  private readonly cache = new Map<string, Cached>()

  constructor(private readonly dir: string) {}

  async list(): Promise<Omit<HistoryEntry, 'name'>[]> {
    const files: string[] = []
    const folders = await readdir(this.dir, { withFileTypes: true }).catch(() => [])
    for (const folder of folders) {
      if (!folder.isDirectory()) continue
      const inside = await readdir(join(this.dir, folder.name)).catch(() => [])
      for (const name of inside) if (name.endsWith('.jsonl')) files.push(join(this.dir, folder.name, name))
    }
    // Forget transcripts that are gone (deleted), so the cache never outgrows the folder.
    const present = new Set(files)
    for (const path of this.cache.keys()) if (!present.has(path)) this.cache.delete(path)
    const entries = await mapLimit(files, READ_LIMIT, (f) => this.read(f))
    return entries.filter((e): e is Omit<HistoryEntry, 'name'> => e !== null).sort((a, b) => b.lastAt - a.lastAt)
  }

  private async read(path: string): Promise<Omit<HistoryEntry, 'name'> | null> {
    const info = await stat(path).catch(() => null)
    if (!info) return null
    const cached = this.cache.get(path)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.entry
    let entry: Omit<HistoryEntry, 'name'> | null = null
    try {
      const head = await headOf(path, info.size)
      // Print-mode runs and conversations without a prompt of yours aren't worth resuming.
      if (head.cwd !== null && head.firstPrompt !== null && head.interactive) {
        const tail = await tailOf(path, info.size)
        entry = { claudeId: basename(path, '.jsonl'), cwd: head.cwd, title: tail.customTitle ?? tail.aiTitle, firstPrompt: head.firstPrompt, lastAt: tail.lastAt ?? info.mtimeMs }
      }
    } catch (err) {
      console.error('[history] unreadable transcript', path, err)
    }
    this.cache.set(path, { mtimeMs: info.mtimeMs, size: info.size, entry })
    return entry
  }
}
