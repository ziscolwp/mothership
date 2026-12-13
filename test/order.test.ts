import { describe, expect, it } from 'vitest'
import { bucketOf, nextNeedingYou, openOrder, stepFrom, toneOf, wantsYou } from '../src/shared/order'
import type { SessionState, WaitKind } from '../src/shared/types'

const s = (id: string, changedAt: number, state: SessionState = 'working', wait: WaitKind | null = null, seen = false) => ({ id, changedAt, state, wait, seen })

describe('what an open session wants from you', () => {
  it('sorts into asks, working, to review and idle', () => {
    expect(bucketOf(s('a', 1, 'needs-you', 'ask'))).toBe('asks')
    expect(bucketOf(s('a', 1, 'needs-you', 'question'))).toBe('asks')
    expect(bucketOf(s('a', 1, 'working'))).toBe('working')
    expect(bucketOf(s('a', 1, 'working', 'background'))).toBe('working')
    expect(bucketOf(s('a', 1, 'starting'))).toBe('working')
    expect(bucketOf(s('a', 1, 'needs-you', 'turn'))).toBe('review')
    expect(bucketOf(s('a', 1, 'needs-you', 'turn', true))).toBe('idle')
    // A permission asks until it is answered; a question you have read steps back.
    expect(bucketOf(s('a', 1, 'needs-you', 'ask', true))).toBe('asks')
    expect(bucketOf(s('a', 1, 'needs-you', 'question', true))).toBe('idle')
    expect(bucketOf(s('a', 1, 'ready'))).toBe('idle')
    expect(bucketOf(s('a', 1, 'ended'))).toBe('idle')
    // Claude has exited and the tab is a plain terminal: nothing to tell you.
    expect(bucketOf(s('a', 1, 'shell'))).toBe('idle')
    expect(wantsYou(s('a', 1, 'shell'))).toBe(false)
  })

  it('reads in a word', () => {
    expect(toneOf(s('a', 1, 'working', 'background'))).toBe('waiting')
    expect(toneOf(s('a', 1, 'needs-you', 'turn'))).toBe('review')
    expect(toneOf(s('a', 1, 'needs-you', 'turn', true))).toBe('done')
    expect(toneOf(s('a', 1, 'needs-you', 'question'))).toBe('asks')
    expect(toneOf(s('a', 1, 'needs-you', 'question', true))).toBe('asked')
    expect(toneOf(s('a', 1, 'needs-you', 'ask', true))).toBe('asks')
    expect(toneOf(s('a', 1, 'ready'))).toBe('ready')
    expect(toneOf(s('a', 1, 'shell'))).toBe('shell')
  })

  it('wants you for a question or unseen finished work, not for work you have looked at', () => {
    expect(wantsYou(s('a', 1, 'needs-you', 'ask', true))).toBe(true)
    expect(wantsYou(s('a', 1, 'needs-you', 'turn'))).toBe(true)
    expect(wantsYou(s('a', 1, 'needs-you', 'turn', true))).toBe(false)
    expect(wantsYou(s('a', 1, 'working'))).toBe(false)
  })
})

describe('the order of open sessions', () => {
  it('puts questions first, then work in progress, then work to review, then the rest', () => {
    const list = [s('idle', 50, 'needs-you', 'turn', true), s('review', 40, 'needs-you', 'turn'), s('work', 30), s('ask', 20, 'needs-you', 'ask'), s('ended', 60, 'ended'), s('ready', 10, 'ready')]
    expect(openOrder(list).map((x) => x.id)).toEqual(['ask', 'work', 'review', 'idle', 'ready', 'ended'])
  })

  it('moves a session to the top of its group when it changes', () => {
    const list = [s('old', 10), s('new', 30), s('mid', 20)]
    expect(openOrder(list).map((x) => x.id)).toEqual(['new', 'mid', 'old'])
    expect(openOrder([s('z', 5), s('y', 5)]).map((x) => x.id)).toEqual(['y', 'z'])
  })

  it('steps to the next and the previous one, round the ends', () => {
    const list = [s('a', 1), s('b', 2), s('c', 3)]
    expect(stepFrom(list, 'a', 1)).toBe('b')
    expect(stepFrom(list, 'c', 1)).toBe('a')
    expect(stepFrom(list, 'a', -1)).toBe('c')
    expect(stepFrom(list, null, 1)).toBe('a')
    expect(stepFrom(list, null, -1)).toBe('c')
    expect(stepFrom(list, 'gone', 1)).toBe('a')
    expect(stepFrom([], null, 1)).toBeNull()
  })

  it('finds the next session that wants you, after the one you are on', () => {
    const list = [s('a', 1, 'needs-you', 'ask'), s('b', 2), s('c', 3, 'needs-you', 'turn'), s('d', 4, 'ready'), s('e', 5, 'needs-you', 'turn', true)]
    expect(nextNeedingYou(list, null)).toBe('a')
    expect(nextNeedingYou(list, 'a')).toBe('c')
    expect(nextNeedingYou(list, 'b')).toBe('c')
    expect(nextNeedingYou(list, 'c')).toBe('a')
    expect(nextNeedingYou(list, 'e')).toBe('a')
    expect(nextNeedingYou([s('a', 1, 'needs-you', 'ask')], 'a')).toBe('a')
    expect(nextNeedingYou([s('a', 1), s('b', 2, 'ended'), s('c', 3, 'needs-you', 'turn', true)], 'a')).toBeNull()
  })
})
