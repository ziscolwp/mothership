// History reads thousands of transcripts: never more than a few at once, or the main process
// runs out of memory (2 533 transcripts, 955 over 8 MB, crashed the app on 2026-11-25).

import { describe, expect, it } from 'vitest'
import { mapLimit } from '../src/main/transcripts'

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1))

describe('mapLimit', () => {
  it('runs at most `limit` calls at a time and keeps the input order', async () => {
    let running = 0
    let peak = 0
    const out = await mapLimit([...Array(50).keys()], 4, async (n) => {
      running += 1
      peak = Math.max(peak, running)
      await tick()
      running -= 1
      return n * 2
    })
    expect(peak).toBe(4)
    expect(out).toEqual([...Array(50).keys()].map((n) => n * 2))
  })

  it('handles an empty list and a limit above the list size', async () => {
    expect(await mapLimit([], 8, async (n: number) => n)).toEqual([])
    expect(await mapLimit([1, 2], 8, async (n) => n + 1)).toEqual([2, 3])
  })
})
