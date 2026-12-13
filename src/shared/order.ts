// The open sessions as a list you can step through, sorted by what they want from you: the ones
// asking you something, the ones at work, the ones with finished work you haven't looked at, then
// the rest. A session moves up by itself when it starts working or asks; the keys jump between them.

import type { SessionState, WaitKind } from './types'

interface Sorted {
  readonly id: string
  readonly state: SessionState
  readonly wait?: WaitKind | null
  readonly changedAt: number
  readonly seen?: boolean
}

/**
 * asks: waiting for your answer. working: Claude is on it. review: finished, not looked at yet.
 * idle: the rest. A permission or a choice asks until you answer it; a turn that ended on a
 * question asks until you have looked at it (Claude often ends on "Want me to…?").
 */
export type Bucket = 'asks' | 'working' | 'review' | 'idle'

export const BUCKETS: readonly Bucket[] = ['asks', 'working', 'review', 'idle']

export const BUCKET_LABEL: Record<Bucket, string> = { asks: 'Asks you', working: 'Working', review: 'To review', idle: 'Idle' }

export function bucketOf(s: Sorted): Bucket {
  if (s.state === 'working' || s.state === 'starting') return 'working'
  if (s.state !== 'needs-you') return 'idle'
  if (s.wait === 'ask' || s.wait == null) return 'asks'
  if (s.seen === true) return 'idle'
  return s.wait === 'question' ? 'asks' : 'review'
}

/** How a session reads in a word, and the colour it takes (a CSS class, `is-<tone>`). */
export type Tone = 'asks' | 'working' | 'waiting' | 'review' | 'asked' | 'done' | 'ready' | 'starting' | 'shell' | 'ended'

export const TONE_LABEL: Record<Tone, string> = {
  asks: 'Asks you',
  working: 'Working',
  waiting: 'Waiting on an agent',
  review: 'To review',
  asked: 'Asked you',
  done: 'Done',
  ready: 'Ready',
  starting: 'Starting',
  shell: 'Terminal',
  ended: 'Ended'
}

export function toneOf(s: Sorted): Tone {
  if (s.state === 'working') return s.wait === 'background' ? 'waiting' : 'working'
  if (s.state !== 'needs-you') return s.state
  const bucket = bucketOf(s)
  if (bucket === 'asks') return 'asks'
  if (bucket === 'review') return 'review'
  // Looked at: a question you read stays marked as one until you answer.
  return s.wait === 'question' ? 'asked' : 'done'
}

/** True for the two kinds that want you: a question, or finished work you haven't looked at. */
export const wantsYou = (s: Sorted): boolean => bucketOf(s) === 'asks' || bucketOf(s) === 'review'

/** By bucket; in a bucket the latest change first (ended ones last); the id settles a tie. */
export function openOrder<T extends Sorted>(sessions: readonly T[]): T[] {
  const rank = (s: T): number => BUCKETS.indexOf(bucketOf(s)) * 2 + (s.state === 'ended' ? 1 : 0)
  return [...sessions].sort((a, b) => rank(a) - rank(b) || b.changedAt - a.changedAt || a.id.localeCompare(b.id))
}

/** The session after (1) or before (-1) the one you are on, round the ends; the first or last when you are on none. */
export function stepFrom(ordered: readonly { readonly id: string }[], current: string | null, by: 1 | -1): string | null {
  if (ordered.length === 0) return null
  const at = ordered.findIndex((s) => s.id === current)
  const next = at === -1 ? (by === 1 ? 0 : ordered.length - 1) : (at + by + ordered.length) % ordered.length
  return ordered[next]?.id ?? null
}

/** The next session that wants you after the one you are on, round the end; null when none does. */
export function nextNeedingYou(ordered: readonly Sorted[], current: string | null): string | null {
  const at = ordered.findIndex((s) => s.id === current)
  const after = [...ordered.slice(at + 1), ...ordered.slice(0, at + 1)]
  return after.find(wantsYou)?.id ?? null
}
