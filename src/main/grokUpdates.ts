// Grok's updates.jsonl stores ACP notifications and xAI's durable turn_completed event.
// https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-shell/src/session/storage/mod.rs
import { cleanPrompt } from '../shared/transcript'
import type { HookInput } from '../shared/types'

type Row = Record<string, unknown>
const row = (value: unknown): Row => typeof value === 'object' && value !== null ? value as Row : {}
const string = (value: unknown): string => typeof value === 'string' ? value : ''

/** Consume only an update addressed to the exact tab, including the legacy envelope. */
export function event(line: string, id: string): Row | null {
  try {
    const envelope = row(JSON.parse(line))
    if (envelope.method !== undefined && envelope.method !== 'session/update' && envelope.method !== '_x.ai/session/update') return null
    const params = envelope.method ? row(envelope.params) : envelope
    if (params.sessionId !== id) return null
    const update = row(params.update)
    if ([params, update, row(update.content)].some(target => {
      const meta = row(target._meta)
      return meta.hostTurn || meta.hideFromScrollback || meta.bash_command
    })) return null
    return update
  } catch {
    return null
  }
}

export function chunk(update: Row): string {
  const content = row(update.content)
  return content.type === 'text' ? string(content.text) : ''
}

export function firstGrokPrompt(head: string, id: string): string | null {
  for (const line of head.split('\n')) {
    if (!line.includes('user_message_chunk')) continue
    const update = event(line, id)
    if (update?.sessionUpdate !== 'user_message_chunk') continue
    const prompt = cleanPrompt(chunk(update))
    if (prompt) return prompt
  }
  return null
}

function tool(update: Row): HookInput {
  const location = row(Array.isArray(update.locations) ? update.locations[0] : null)
  const input = row(update.rawInput)
  const path = string(location.path) || string(input.file_path) || string(input.target_file) || string(input.path)
  if (update.kind === 'read' && path && path.length < 4096 && !path.includes('\0')) {
    return { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path } }
  }
  // Don't use arbitrary shell arguments, raw tool responses or model text as file permissions.
  const label = cleanPrompt(string(update.title)) ?? 'Using a tool'
  return { hook_event_name: 'PreToolUse', tool_name: label }
}

const MAX_LINE = 512 * 1024

/** One bounded decoder per tab. Bytes stay intact across reads that split a multibyte character. */
export class GrokUpdates {
  private last = ''
  private readonly tools = new Set<string>()
  private pending: Buffer = Buffer.alloc(0)
  private skipping = false

  constructor(private readonly id: string, private readonly emit: (input: HookInput) => void) {}

  push(bytes: Buffer): void {
    const data = this.pending.length ? Buffer.concat([this.pending, bytes]) : bytes
    let start = 0
    for (;;) {
      const end = data.indexOf(10, start)
      if (end < 0) break
      if (!this.skipping && end - start <= MAX_LINE) {
        const update = event(data.toString('utf8', start, end), this.id)
        if (update) this.handle(update)
      }
      this.skipping = false
      start = end + 1
    }
    if (data.length - start > MAX_LINE) this.skipping = true
    this.pending = this.skipping || start === data.length ? Buffer.alloc(0) : Buffer.from(data.subarray(start))
  }

  private handle(update: Row): void {
    switch (update.sessionUpdate) {
      case 'user_message_chunk': {
        const prompt = cleanPrompt(chunk(update))
        if (prompt) {
          this.last = ''
          this.emit({ hook_event_name: 'UserPromptSubmit', prompt })
        }
        break
      }
      case 'tool_call':
      case 'tool_call_update': {
        // Grok can emit an untyped pending call before the structured read and its location.
        if (update.status === 'pending' && update.kind === 'other') break
        if (Array.isArray(update.content)) {
          const images = update.content.map(v => row(row(v).content))
            .filter(v => v.type === 'image' && typeof v.data === 'string' && typeof v.mimeType === 'string')
            .slice(0, 4).map(({ data, mimeType }) => ({ type: 'image', data, mimeType }))
          if (images.length) this.emit({ hook_event_name: 'PostToolUse', tool_name: 'Grok', tool_response: images })
        }
        if (update.sessionUpdate === 'tool_call_update' && !update.kind) break
        const id = string(update.toolCallId).slice(0, 128)
        if (id && this.tools.has(id)) break
        if (this.tools.size >= 256) this.tools.clear()
        if (id) this.tools.add(id)
        this.last = ''
        this.emit(tool(update))
        break
      }
      case 'agent_message_chunk':
        this.last = (this.last + chunk(update)).slice(-8192)
        break
      case 'turn_completed': {
        const last = string(update.agent_result).slice(-8192) || this.last
        this.last = ''
        this.tools.clear()
        this.emit(update.stop_reason === 'error' ? { hook_event_name: 'StopFailure' } : { hook_event_name: 'Stop', last_assistant_message: last })
        break
      }
    }
  }
}
