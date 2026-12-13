import type { ChatMessage } from '../../shared/chat'
import { rows } from '../codex-io'
import { recordedTime } from './work'

export function message(id: string, role: ChatMessage['role'], value: string, timestamp?: unknown): ChatMessage | null {
  const words = value.trim()
  if (!words) return null
  const text = words.length > 32768 ? words.slice(0,32767).trimEnd() + '…' : words
  const at = recordedTime(typeof timestamp === 'string' ? Date.parse(timestamp) : timestamp)
  return {id,role,text,...(at && {at})}
}

export function parts(content: unknown): string {
  return rows(content).flatMap(part => part.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n')
}
