import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Only files created here may be unlinked when a step falls off the Activity list. */
export class SessionShots {
  private next = 0
  private bytes = 0
  private closed = false
  private readonly saved = new Map<string, number>()

  constructor(private readonly dir: string, private readonly limit = 128 * 1024 * 1024) {}

  async save(mime: string, base64: string): Promise<string | undefined> {
    if (this.closed || !base64 || base64.length > 24 * 1024 * 1024) return
    const kind = /^image\/(png|jpeg|gif|webp)$/.exec(mime)?.[1]
    if (!kind) return
    const size = Buffer.byteLength(base64, 'base64')
    if (!size || this.bytes + size > this.limit) return
    this.bytes += size
    const path = join(this.dir, `${++this.next}.${kind === 'jpeg' ? 'jpg' : kind}`)
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      await writeFile(path, Buffer.from(base64, 'base64'), { flag: 'wx', mode: 0o600 })
      if (this.closed) {
        await this.close()
        return
      }
      this.saved.set(path, size)
      return path
    } catch (error) {
      this.bytes -= size
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(path, { force: true }).catch(() => undefined)
      if (this.closed) await this.close()
      return
    }
  }

  async drop(path: string): Promise<void> {
    const size = this.saved.get(path)
    if (!size) return
    this.saved.delete(path)
    try {
      await rm(path, { force: true })
      this.bytes -= size
    } catch {
      // Keep its reservation until the session ends.
    }
  }

  async close(): Promise<void> {
    this.closed = true
    await rm(this.dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
