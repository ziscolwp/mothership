import type { LiveSession } from '../../shared/types'
import type { Provider } from '../../shared/profiles'
import type { ChatMessage } from '../../shared/chat'
import { canReply } from '../../shared/chatInput'

/** Inspect the cursor row only. Never interpret scrollback, tool output or a menu as conversation. */
export function chatReady(provider: Provider, line: string, x: number, bracketed: boolean, hint: boolean): boolean {
  const match = /^\s{0,5}([›❯>]) /.exec(line.padEnd(x))
  if (!match || x !== match[0].length) return false
  const tail = line.slice(x).trim()
  if (provider === 'codex' && match[1] !== '›') return false
  if (provider === 'claude' && match[1] !== '❯' && match[1] !== '>') return false
  // Very long sessions can lose the initial terminal-mode sequence from the retained snapshot.
  if (provider === 'codex' && tail === 'Ask Codex to do anything') return hint
  if (!bracketed || /^\d+[.)]\s|^(?:yes|no|allow|deny|approve|reject)\b/i.test(tail)) return false
  return tail === '' || hint
}

export function shouldShowChat(session: LiveSession, prompt: boolean, manualTerminal: boolean): boolean {
  return !manualTerminal && prompt && (canReply(session) || session.state === 'working')
}

export interface Pending {
  readonly after?: string
  readonly message: ChatMessage
}

/** A submitted message stays visible during the gap before the provider records it. */
export function mergePending(messages: readonly ChatMessage[], pending?: Pending): readonly ChatMessage[] {
  if (!pending) return messages
  const index = messages.findLastIndex(item => item.id === pending.after)
  if (messages.slice(index + 1).some(item => item.role === 'user' &&
    (index >= 0 || item.text.trim() === pending.message.text.trim()))) return messages
  return [...messages, pending.message]
}
