import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Seen } from '../src/main/seen'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

describe('sessions you have looked at', () => {
  it('stay seen until they change again', () => {
    const seen = new Seen()
    expect(seen.has({ id: 'a', changedAt: 10 })).toBe(false)
    seen.mark({ id: 'a', changedAt: 10 })
    expect(seen.has({ id: 'a', changedAt: 10 })).toBe(true)
    expect(seen.has({ id: 'a', changedAt: 11 })).toBe(false)
  })

  it('forgets sessions that are gone', () => {
    const seen = new Seen()
    seen.mark({ id: 'a', changedAt: 1 })
    seen.mark({ id: 'b', changedAt: 2 })
    seen.keep(['b'])
    expect(seen.has({ id: 'a', changedAt: 1 })).toBe(false)
    expect(seen.has({ id: 'b', changedAt: 2 })).toBe(true)
  })

  it('is still known after the app restarts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seen-'))
    dirs.push(dir)
    const file = join(dir, 'seen.json')
    const first = new Seen(file)
    await first.load()
    first.mark({ id: 'a', changedAt: 5 })
    await new Promise((r) => setTimeout(r, 50))
    const second = new Seen(file)
    await second.load()
    expect(second.has({ id: 'a', changedAt: 5 })).toBe(true)
  })
})
