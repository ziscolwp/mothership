/** Public text and bounded, display-only details for the selected conversation. */
export interface ChatMessage {
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly id: string
  readonly at?: number
  /** On the reply when complete, otherwise on the request while work is underway. */
  readonly work?: ChatWork
}

export interface ChatWork {
  readonly steps: readonly ChatStep[]
  readonly files: readonly ChatChange[]
  readonly durationMs?: number
  readonly truncated?: boolean
  readonly filesTruncated?: boolean
}

export interface ChatStep {
  readonly kind: 'note' | 'read' | 'command' | 'search' | 'edit' | 'agent' | 'tool' | 'image'
  readonly text: string
  readonly status?: 'running' | 'completed' | 'failed' | 'declined'
  readonly at?: number
}

export interface ChatChange {
  readonly path: string
  readonly operation: 'add' | 'update' | 'delete'
  readonly added?: number
  readonly removed?: number
  readonly preview?: string
  readonly clipped?: boolean
}
