import type { LiveSession } from '../../shared/types'
import type { Pending } from './prompt'

export interface Draft {
  readonly text: string
  readonly files: readonly string[]
}

export const blank: Draft = { text: '', files: [] }
interface Tab {
  thread: string
  linked: boolean
  draft: Draft
  terminal: boolean
  pending?: Pending
}

/** No draft or copy of the conversation goes to local storage. Closed tabs release everything. */
const tabs = new Map<string, Tab>()
export function chatTab(session: LiveSession): Tab {
  const old = tabs.get(session.id)
  if (old && (old.thread === session.claudeId || (session.provider === 'codex' && !old.linked && session.linked))) {
    // The first Codex prompt replaces the temporary ID with its actual conversation ID.
    old.thread = session.claudeId
    old.linked = !!session.linked
    return old
  }
  const next = { thread:session.claudeId, linked:!!session.linked, draft:blank, terminal:false }
  tabs.set(session.id, next)
  return next
}
export function forgetChat(id: string): void {
  tabs.delete(id)
}
