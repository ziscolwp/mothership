import { describe, expect, it } from 'vitest'
import { afterHook, afterInput } from '../src/shared/state'

const fresh = { state: 'starting' as const, wait: null, reason: null, firstPrompt: null }

describe('session states', () => {
  it('starting → ready → working → needs you, telling you once', () => {
    const ready = afterHook(fresh, { hook_event_name: 'SessionStart', source: 'startup' })
    expect(ready.state).toBe('ready')
    const working = afterHook(ready, { hook_event_name: 'UserPromptSubmit', prompt: 'Retime the intro\nand the outro' })
    expect(working).toMatchObject({ state: 'working', firstPrompt: 'Retime the intro', notify: false })
    const done = afterHook(working, { hook_event_name: 'Stop' })
    expect(done).toMatchObject({ state: 'needs-you', wait: 'turn', reason: 'Finished its turn', notify: true })
    expect(afterHook(done, { hook_event_name: 'Stop' }).notify).toBe(false)
  })

  it('keeps the first prompt from the first turn', () => {
    const one = afterHook({ ...fresh, state: 'ready' }, { hook_event_name: 'UserPromptSubmit', prompt: 'first' })
    const two = afterHook({ ...one, state: 'needs-you' }, { hook_event_name: 'UserPromptSubmit', prompt: 'second' })
    expect(two.firstPrompt).toBe('first')
  })

  it('a permission question needs you; answering it puts Claude back to work', () => {
    const asked = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash' })
    expect(asked).toMatchObject({ state: 'needs-you', wait: 'ask', reason: 'Claude needs your permission to use Bash', notify: true })
    expect(afterInput(asked, '1').state).toBe('working')
  })

  it('typing after a finished turn waits for the prompt to be sent', () => {
    const turn = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop' })
    expect(afterInput(turn, 'h').state).toBe('needs-you')
  })

  it('the idle reminder after a turn changes nothing and tells nothing', () => {
    const turn = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop' })
    const reminder = afterHook(turn, { hook_event_name: 'Notification', message: 'Claude is waiting for your input', notification_type: 'idle_prompt' })
    expect(reminder).toMatchObject({ state: 'needs-you', reason: 'Finished its turn', notify: false })
  })

  it('a turn that ends while a background agent still runs keeps working, and tells nothing', () => {
    const tasks = [{ type: 'subagent', status: 'running', description: 'Rendering final v8' }]
    const waiting = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'v8 is being built now.', background_tasks: tasks })
    expect(waiting).toMatchObject({ state: 'working', wait: 'background', reason: 'Waiting for 1 background agent: Rendering final v8', said: 'v8 is being built now.', notify: false })
    // The agent reports back: a turn Claude starts by itself, then it really finishes.
    const back = afterHook(waiting, { hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>' })
    expect(back).toMatchObject({ state: 'working', wait: null, reason: null, said: null })
    expect(afterHook(back, { hook_event_name: 'Stop', last_assistant_message: 'The render is done.', background_tasks: [] })).toMatchObject({ state: 'needs-you', wait: 'turn', said: 'The render is done.', notify: true })
  })

  it('a command left running in the background does not hold a finished turn back', () => {
    const done = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Studio is up.', background_tasks: [{ type: 'shell', description: 'remotion studio' }] })
    expect(done).toMatchObject({ state: 'needs-you', wait: 'turn' })
  })

  it('a turn that ends on a question asks you, even with an agent still running', () => {
    const asked = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Half done.\n\nShould I open the project?', background_tasks: [{ type: 'subagent' }] })
    expect(asked).toMatchObject({ state: 'needs-you', wait: 'question', reason: 'Asked you a question', said: 'Should I open the project?', notify: true })
    // Typing the answer changes nothing until it is sent.
    expect(afterInput(asked, 'y').state).toBe('needs-you')
  })

  it('shows what it is doing while it works, and clears it when the turn ends', () => {
    const working = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } })
    expect(working).toMatchObject({ state: 'working', activity: 'Running npm test', notify: false })
    expect(afterHook(working, { hook_event_name: 'Stop' }).activity).toBeNull()
  })

  it('a tool call by the conversation itself means Claude is on a turn, even with no prompt before it', () => {
    // Something in the background woke it after a finished turn.
    const turn = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Done.' })
    const woke = afterHook(turn, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/a/b.md' } })
    expect(woke).toMatchObject({ state: 'working', wait: null, reason: null, activity: 'Reading b.md', notify: false })
    // So its next finish tells you again.
    expect(afterHook(woke, { hook_event_name: 'Stop' }).notify).toBe(true)
    // While it waits for a background agent, the agent's calls show; its own call ends the wait.
    const waiting = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', background_tasks: [{ type: 'subagent' }] })
    expect(afterHook(waiting, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'render' }, agent_id: 'a1' })).toMatchObject({ state: 'working', wait: 'background', activity: 'Running render' })
    expect(afterHook(waiting, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } })).toMatchObject({ state: 'working', wait: null, reason: null })
  })

  it('asks you at once for a permission, a choice or a plan', () => {
    const permission = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'rm -rf out' } })
    expect(permission).toMatchObject({ state: 'needs-you', wait: 'ask', reason: 'Asks permission: Running rm -rf out', notify: true })
    // The reminder six seconds later is the same question.
    expect(afterHook(permission, { hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' })).toMatchObject({ reason: 'Asks permission: Running rm -rf out', notify: false })
    // A tool that started beside it doesn't answer it; your key does.
    expect(afterHook(permission, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/a/b.md' } })).toMatchObject({ state: 'needs-you', wait: 'ask' })
    expect(afterInput(permission, '1')).toMatchObject({ state: 'working', wait: null })
    const choice = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which cut?' }] } })
    expect(choice).toMatchObject({ state: 'needs-you', wait: 'ask', reason: 'Which cut?', notify: true })
    expect(afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'PreToolUse', tool_name: 'ExitPlanMode' })).toMatchObject({ state: 'needs-you', wait: 'ask', reason: 'Has a plan for you to approve' })
  })

  it('a subagent\'s tool call never answers a question for you', () => {
    const asked = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'PermissionRequest', tool_name: 'Bash' })
    expect(afterHook(asked, { hook_event_name: 'PreToolUse', tool_name: 'Read', agent_id: 'a1' }).state).toBe('needs-you')
    // Nor a question Claude ended its turn on.
    const question = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Which one?' })
    expect(afterHook(question, { hook_event_name: 'PreToolUse', tool_name: 'Read', agent_id: 'a1' })).toMatchObject({ state: 'needs-you', wait: 'question' })
    expect(afterHook(question, { hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'general-purpose' })).toMatchObject({ state: 'needs-you', wait: 'question' })
  })

  it('an agent that goes on working after the turn ended puts the session back to work, telling nothing', () => {
    // The turn ended with no agent listed (it was waiting on a command of its own); then it carries on.
    const turn = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Half done.' })
    const started = afterHook(turn, { hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'general-purpose' })
    expect(started).toMatchObject({ state: 'working', wait: 'background', reason: 'Waiting for a background agent', said: 'Half done.', notify: false })
    const called = afterHook(turn, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'render' }, agent_id: 'a1', agent_type: 'general-purpose' })
    expect(called).toMatchObject({ state: 'working', wait: 'background', reason: 'Waiting for a background agent', activity: 'Running render', notify: false })
    // The helpers Claude Code runs by itself after a turn (no type) are not work.
    expect(afterHook(turn, { hook_event_name: 'SubagentStart', agent_id: 'x', agent_type: '' })).toMatchObject({ state: 'needs-you', wait: 'turn' })
    expect(afterHook(turn, { hook_event_name: 'PreToolUse', tool_name: 'Read', agent_id: 'x', agent_type: '' })).toMatchObject({ state: 'needs-you', wait: 'turn' })
    // It hands its result back: Claude takes a turn, and its end tells you.
    const back = afterHook(started, { hook_event_name: 'UserPromptSubmit', prompt: '<agent-message>' })
    expect(afterHook(back, { hook_event_name: 'Stop', last_assistant_message: 'All done.' })).toMatchObject({ state: 'needs-you', wait: 'turn', notify: true })
  })

  it('an idle reminder while it waits for agents means they are gone: it is yours', () => {
    // Claude Code sends no reminder while a background agent runs (seen on 2.1.326), so one that
    // arrives during the wait means nothing is left to wake Claude (you stopped the agents).
    const tasks = [{ id: 'a1', type: 'subagent', status: 'running' }, { id: 'a2', type: 'subagent', status: 'running' }, { id: 'b1', type: 'shell', status: 'running' }]
    const waiting = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Two fixers are still running.', background_tasks: tasks })
    expect(waiting).toMatchObject({ state: 'working', wait: 'background', reason: 'Waiting for 2 background agents', running: '1 command' })
    const reminded = afterHook(waiting, { hook_event_name: 'Notification', message: 'Claude is waiting for your input', notification_type: 'idle_prompt' })
    expect(reminded).toMatchObject({ state: 'needs-you', wait: 'turn', reason: 'Stopped, waiting for you', said: 'Two fixers are still running.', notify: true })
  })

  it('counts the agents down as each one finishes', () => {
    const tasks = [{ id: 'a1', type: 'subagent', status: 'running', description: 'Plates P1' }, { id: 'a2', type: 'subagent', status: 'running', description: 'Plates P2' }]
    const waiting = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', background_tasks: tasks })
    // One finishes: it is still in its own list of what runs.
    const one = afterHook(waiting, { hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'general-purpose', background_tasks: tasks })
    expect(one).toMatchObject({ state: 'working', wait: 'background', reason: 'Waiting for 1 background agent: Plates P2', notify: false })
    // The last one finishes: Claude is about to be woken with its result, so nothing is said yet.
    const none = afterHook(one, { hook_event_name: 'SubagentStop', agent_id: 'a2', agent_type: 'general-purpose', background_tasks: [tasks[1]!] })
    expect(none).toMatchObject({ state: 'working', wait: 'background', notify: false })
    // During a turn, an agent that finishes changes nothing.
    const working = { ...fresh, state: 'working' as const }
    expect(afterHook(working, { hook_event_name: 'SubagentStop', agent_id: 'a1', background_tasks: tasks })).toMatchObject({ state: 'working', wait: null, reason: null })
  })

  it('says what else still runs in the background when a turn ends', () => {
    const tasks = [{ type: 'shell', description: 'remotion studio' }, { type: 'shell' }, { type: 'monitor' }]
    const done = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Studio is up.', background_tasks: tasks })
    expect(done).toMatchObject({ state: 'needs-you', wait: 'turn', running: '2 commands and 1 monitor' })
    expect(afterHook(done, { hook_event_name: 'UserPromptSubmit', prompt: 'next' }).running).toBeNull()
    expect(afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', background_tasks: [] }).running).toBeNull()
  })

  it('a turn that ends without saying so is yours: an error, or an interrupt', () => {
    const working = { ...fresh, state: 'working' as const, activity: 'Running the render' }
    expect(afterHook(working, { hook_event_name: 'StopFailure' })).toMatchObject({ state: 'needs-you', wait: 'turn', reason: 'Stopped on an error', activity: null, notify: true })
    // Esc sends no Stop; the reminder a minute later is the first the app hears.
    const reminded = afterHook(working, { hook_event_name: 'Notification', message: 'Claude is waiting for your input', notification_type: 'idle_prompt' })
    expect(reminded).toMatchObject({ state: 'needs-you', wait: 'turn', reason: 'Stopped, waiting for you', activity: null, notify: true })
  })

  it('news that is not a question changes nothing', () => {
    const working = { ...fresh, state: 'working' as const }
    for (const kind of ['computer_use_enter', 'push_notification', 'model_refusal_fallback', 'quota_auto_resume_disabled']) {
      expect(afterHook(working, { hook_event_name: 'Notification', message: 'x', notification_type: kind }).state).toBe('working')
    }
    expect(afterHook(working, { hook_event_name: 'Notification', message: 'Press Enter to continue', notification_type: 'quota_auto_resume_stale' })).toMatchObject({ state: 'needs-you', wait: 'ask' })
    expect(afterHook(working, { hook_event_name: 'Notification', message: 'Continuing after the limit reset', notification_type: 'quota_auto_resume_fired' }).state).toBe('working')
    expect(afterHook(working, { hook_event_name: 'Notification', message: 'Signed in', notification_type: 'auth_success' }).state).toBe('working')
  })

  it('when Claude exits, the tab is a plain terminal until Claude starts in it again', () => {
    const done = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop', last_assistant_message: 'Done.' })
    // /exit: Claude says it ends, then the tab's script says it has gone.
    const left = afterHook(done, { hook_event_name: 'SessionEnd', reason: 'other' })
    expect(left).toMatchObject({ state: 'shell', wait: null, reason: null, activity: null, notify: false })
    expect(afterHook(left, { hook_event_name: 'ClaudeExit' })).toMatchObject({ state: 'shell' })
    // A crash says nothing itself: the script's word is enough.
    expect(afterHook({ ...fresh, state: 'working', activity: 'Running the render' }, { hook_event_name: 'ClaudeExit' })).toMatchObject({ state: 'shell', activity: null, notify: false })
    // An event that was still on its way when Claude went changes nothing.
    for (const late of [{ hook_event_name: 'Stop' }, { hook_event_name: 'PreToolUse', tool_name: 'Read' }, { hook_event_name: 'Notification', message: 'x' }, { hook_event_name: 'UserPromptSubmit', prompt: 'x' }]) {
      expect(afterHook(left, late)).toMatchObject({ state: 'shell', notify: false })
    }
    // You type `claude` in that terminal: it is a session again.
    const again = afterHook(left, { hook_event_name: 'SessionStart', source: 'startup' })
    expect(again).toMatchObject({ state: 'ready', wait: null })
    expect(afterHook(again, { hook_event_name: 'UserPromptSubmit', prompt: 'go on' }).state).toBe('working')
  })

  it('/clear and /resume start another conversation in the same Claude: the session goes on', () => {
    const done = afterHook({ ...fresh, state: 'working' }, { hook_event_name: 'Stop' })
    for (const reason of ['clear', 'resume']) {
      const cleared = afterHook(done, { hook_event_name: 'SessionEnd', reason })
      expect(cleared).toMatchObject({ state: 'needs-you', wait: 'turn' })
      expect(afterHook(cleared, { hook_event_name: 'SessionStart', source: reason }).state).toBe('needs-you')
    }
  })

  it('a closed terminal stays ended', () => {
    const ended = { ...fresh, state: 'ended' as const }
    expect(afterHook(ended, { hook_event_name: 'UserPromptSubmit', prompt: 'x' }).state).toBe('ended')
    expect(afterHook(ended, { hook_event_name: 'SessionStart' }).state).toBe('ended')
  })
})
