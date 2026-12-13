import { describe, expect, it } from 'vitest'
import { firstGrokPrompt, GrokUpdates } from '../src/main/grokUpdates'
import type { HookInput } from '../src/shared/types'

function line(update: object): string {
  return JSON.stringify({ sessionId: 'id', update }) + '\n'
}
function decode(...rows: object[]): HookInput[] {
  const events: HookInput[] = []
  const stream = new GrokUpdates('id', e => events.push(e))
  for (const row of rows) stream.push(Buffer.from(line(row)))
  return events
}

describe('Grok update format', () => {
  it('waits for the canonical read and shows each image only once even with repeated tool updates', () => {
    const early = { sessionUpdate: 'tool_call', toolCallId: 't', title: 'read_file', kind: 'other', status: 'pending' }
    const read = { sessionUpdate: 'tool_call_update', toolCallId: 't', kind: 'read', rawInput: { target_file: 'image.png' } }
    const completed = { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }
    expect(decode(early, read, read, completed)).toEqual([{ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'image.png' } }])
  })

  it('shows generic actions without raw tool inputs, then surfaces small ACP image results', () => {
    const call = { sessionUpdate: 'tool_call', kind: 'execute', title: 'Run preview', rawInput: { any: 'omitted' } }
    const image = { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }
    const result = { sessionUpdate: 'tool_call_update', status: 'completed', content: [{ type: 'content', content: image }, { type: 'text', text: 'not displayed' }] }
    expect(decode(call, result)).toEqual([
      { hook_event_name: 'PreToolUse', tool_name: 'Run preview' },
      { hook_event_name: 'PostToolUse', tool_name: 'Grok', tool_response: [image] }
    ])
  })

  it('honours visible text and rejects malformed legacy notifications and non-authorized methods', () => {
    const user = { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'open pictures' } }
    const fake = JSON.stringify({ method: 'other', params: { sessionId: 'id', update: user } })
    expect(firstGrokPrompt(fake + '\n' + line({ ...user, _meta: { hideFromScrollback: true } }) + line(user), 'id')).toBe('open pictures')
    expect(decode({ sessionUpdate: 'tool_call', kind: 'execute' }, { sessionUpdate: 'turn_completed', agent_result: 'Looks good.' })).toEqual([
      { hook_event_name: 'PreToolUse', tool_name: 'Using a tool' },
      { hook_event_name: 'Stop', last_assistant_message: 'Looks good.' }
    ])
  })
})
