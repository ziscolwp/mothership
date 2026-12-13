import type { LiveSession } from './types'

type State = Pick<LiveSession, 'state' | 'wait'>

/** A permission or menu requires the original controls. A normal follow-up question is text. */
export function canReply(s: State): boolean {
  return s.state === 'ready' || (s.state === 'needs-you' && (s.wait === 'turn' || s.wait === 'question'))
}

export function messageProblem(text: string): string | null {
  if (!text.trim()) return 'Write a message first.'
  if (text.length > 65536) return 'This message is too long. Send it in smaller parts.'
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return 'Remove special control characters before sending.'
  if (/^\s*(?:!|\/[\w:-]+(?:\s|$))/.test(text)) return 'Use Terminal for commands. Your draft will stay here.'
  return null
}

/** Keep all user text inside one bracketed paste. Only the app can add Escape or Return. */
export function chatBytes(s: State, text: unknown): string | null {
  if (text === null) return s.state === 'working' && s.wait !== 'background' ? '\x1b' : null
  if (!canReply(s) || typeof text !== 'string' || messageProblem(text)) return null
  return '\x1b[200~' + text.replaceAll('\n', '\r') + '\x1b[201~\r'
}
