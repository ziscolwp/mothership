// Which sessions you have looked at since they last changed, kept in seen.json so finished work
// you already read doesn't ask for you again after the app restarts.

import { readFile } from 'node:fs/promises'
import { writeJson } from './store'

interface Changed {
  readonly id: string
  readonly changedAt: number
}

export class Seen {
  private at = new Map<string, number>()
  /** The write in progress: the next one waits for it (they share one temporary file). */
  private writing: Promise<void> = Promise.resolve()

  /** `file` null keeps it in memory only (tests). */
  constructor(private readonly file: string | null = null) {}

  async load(): Promise<void> {
    if (this.file === null) return
    try {
      const value = JSON.parse(await readFile(this.file, 'utf8')) as { seen?: Record<string, unknown> }
      this.at = new Map(Object.entries(value.seen ?? {}).filter((e): e is [string, number] => typeof e[1] === 'number'))
    } catch {
      // No file yet, or an unreadable one: nothing has been looked at.
    }
  }

  /** You are looking at this session as it is now. */
  mark(s: Changed): void {
    if (this.at.get(s.id) === s.changedAt) return
    this.at.set(s.id, s.changedAt)
    this.save()
  }

  /** True until the session changes again. */
  has(s: Changed): boolean {
    return this.at.get(s.id) === s.changedAt
  }

  /** Forgets sessions that are gone. */
  keep(ids: readonly string[]): void {
    const open = new Set(ids)
    let dropped = false
    for (const id of [...this.at.keys()]) if (!open.has(id)) dropped = this.at.delete(id) || dropped
    if (dropped) this.save()
  }

  private save(): void {
    const file = this.file
    if (file === null) return
    this.writing = this.writing.then(() => writeJson(file, { seen: Object.fromEntries(this.at) })).catch((err: unknown) => console.error('[seen] not saved', err))
  }
}
