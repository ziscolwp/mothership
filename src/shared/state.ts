// How a session's state follows Claude Code's hook events and your typing.

import { describeTool, endsOnQuestion, leftRunning, questionOf, saidOf, waitingOn } from './activity'
import { cleanPrompt } from './transcript'
import type { HookInput, LiveSession, SessionState, WaitKind } from './types'

type Fields = Pick<LiveSession, 'state' | 'wait' | 'reason' | 'firstPrompt' | 'activity' | 'said' | 'running'>

export interface Change {
  readonly state: SessionState
  readonly wait: WaitKind | null
  readonly reason: string | null
  readonly firstPrompt: string | null
  /** What it is doing right now, while it works. */
  readonly activity: string | null
  /** The gist of what it last said, once its turn ends. */
  readonly said: string | null
  /** What the finished turn left running that doesn't report back. */
  readonly running: string | null
  /** True when this change should tell you (it just started needing you). */
  readonly notify: boolean
}

const same = (s: Fields): Change => ({ state: s.state, wait: s.wait, reason: s.reason, firstPrompt: s.firstPrompt, activity: s.activity ?? null, said: s.said ?? null, running: s.running ?? null, notify: false })

/**
 * The notifications that mean Claude waits for an answer from you. Every other kind is news
 * ("signed in", "continuing after the limit reset") and changes nothing.
 */
const ASKS = new Set(['permission_prompt', 'worker_permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input', 'quota_auto_resume_stale'])

/** The event the tab's own script sends once the claude process has gone (see main/shell.ts). */
export const CLAUDE_EXIT = 'ClaudeExit'

/** A SessionEnd for these reasons is followed by another conversation in the same Claude. */
const CARRIES_ON = new Set(['clear', 'resume'])

/** The turn is over and it is yours: it finished, or it stopped (an error, an interrupt). */
const yours = (s: Fields, reason: string, said: string | null): Change => ({ ...same(s), state: 'needs-you', wait: 'turn', reason, activity: null, said, notify: s.state !== 'needs-you' })

/** It stopped mid-turn for you: a permission, a question with choices, a plan to approve. */
const asks = (s: Fields, reason: string): Change => ({ ...same(s), state: 'needs-you', wait: 'ask', reason, notify: s.state !== 'needs-you' })

/** Claude has exited: the tab is a plain terminal now. */
const shell = (s: Fields): Change => ({ ...same(s), state: 'shell', wait: null, reason: null, activity: null, running: null })

/** Its turn is over, and an agent it started is at work: it carries on by itself. */
const waitsOnAgent = (s: Fields, activity: string | null): Change => ({ ...same(s), state: 'working', wait: 'background', reason: 'Waiting for a background agent', activity })

/** A finished turn nobody is asked about: an agent seen at work then means Claude isn't done. */
const turnOver = (s: Fields): boolean => s.state === 'needs-you' && s.wait === 'turn'

/** The session after one hook event. A closed terminal stays ended. */
export function afterHook(s: Fields, input: HookInput): Change {
  if (s.state === 'ended') return same(s)
  // Claude has exited: only a Claude starting in that terminal changes that. (An event that was
  // still on its way when Claude went must not bring the session back.)
  if (s.state === 'shell' && input.hook_event_name !== 'SessionStart') return same(s)
  // Inside a subagent: it never says the conversation itself moved on.
  const inAgent = Boolean(input.agent_id)
  switch (input.hook_event_name) {
    case 'SessionStart':
      // A resume, /clear or /compact starts again too; only a launch (also one typed into the
      // terminal Claude left behind) moves on to "ready".
      return s.state === 'starting' || s.state === 'shell' ? { ...same(s), state: 'ready', wait: null, reason: null } : same(s)
    case 'UserPromptSubmit':
      // Your prompt, or a background agent reporting back: Claude is on a turn again.
      return { state: 'working', wait: null, reason: null, firstPrompt: s.firstPrompt ?? cleanPrompt(input.prompt ?? ''), activity: null, said: null, running: null, notify: false }
    case 'PreToolUse': {
      const tool = input.tool_name ?? ''
      if (tool === 'AskUserQuestion') return asks(s, questionOf(input.tool_input) ?? 'Asks you a question')
      if (tool === 'ExitPlanMode') return asks(s, 'Has a plan for you to approve')
      const activity = describeTool(tool, input.tool_input)
      if (inAgent) {
        // A subagent's call shows what is being done, where Claude is at work or waits for that agent.
        if (s.state === 'working') return { ...same(s), activity }
        // After a finished turn, an agent of a known kind at work means Claude isn't done (the
        // helpers Claude Code runs by itself after each turn have no type).
        return turnOver(s) && input.agent_type ? waitsOnAgent(s, activity) : same(s)
      }
      // A permission or a choice stays open until you answer it (see afterInput): tools that
      // started beside it don't mean you did.
      if (s.state === 'starting' || (s.state === 'needs-you' && s.wait === 'ask')) return same(s)
      // The conversation itself runs a tool: Claude is on a turn, whatever it was before
      // (something in the background woke it without a prompt).
      return { ...same(s), state: 'working', wait: null, reason: null, activity, running: null }
    }
    case 'PermissionRequest':
      return asks(s, `Asks permission: ${describeTool(input.tool_name ?? '', input.tool_input)}`)
    case 'SubagentStart':
      // An agent starts after the turn ended (it was waiting on a command of its own).
      return turnOver(s) && input.agent_type ? waitsOnAgent(s, null) : same(s)
    case 'SubagentStop': {
      // One of the agents it waits for finished: say how many are left. After the last one Claude
      // is woken with the result, so the wait stands until that turn starts.
      if (s.state !== 'working' || s.wait !== 'background') return same(s)
      const left = waitingOn(input.background_tasks, input.agent_id)
      return left === null ? same(s) : { ...same(s), reason: left }
    }
    case 'Stop': {
      const message = input.last_assistant_message
      const said = saidOf(message)
      const running = leftRunning(input.background_tasks)
      if (endsOnQuestion(message)) return { ...yours(s, 'Asked you a question', said), wait: 'question', running }
      // Agents it started still run and will wake it: it isn't waiting for you yet.
      const waiting = waitingOn(input.background_tasks)
      if (waiting !== null) return { ...same(s), state: 'working', wait: 'background', reason: waiting, activity: null, said, running }
      return { ...yours(s, 'Finished its turn', said), running }
    }
    case 'StopFailure':
      // The turn ended on an error (the API was overloaded, the limit was hit).
      return yours(s, 'Stopped on an error', null)
    case 'Notification': {
      const kind = input.notification_type
      if (kind === 'idle_prompt' || /waiting for your input/i.test(input.message ?? '')) {
        // "Still waiting for your input", a minute after Claude went quiet. After a turn it says
        // nothing new. While the app thinks Claude works, the turn ended without saying so (you
        // pressed Esc), and it is yours. Claude Code sends none while a background agent runs
        // (2.1.326, an agent at work for 78 s), so one that comes while the app waits for agents
        // means they are gone (you stopped them): yours too.
        return s.state === 'working' ? yours(s, 'Stopped, waiting for you', s.said ?? null) : same(s)
      }
      if (kind !== undefined && !ASKS.has(kind)) return same(s)
      // The same permission question, said again a few seconds later.
      if (s.state === 'needs-you' && s.wait === 'ask') return same(s)
      return asks(s, input.message?.trim() || 'Needs your input')
    }
    case 'SessionEnd':
      // /clear and /resume end one conversation and start the next in the same Claude.
      return CARRIES_ON.has(input.reason ?? '') ? same(s) : shell(s)
    case CLAUDE_EXIT:
      return shell(s)
    default:
      return same(s)
  }
}

/** You typed into the terminal: answering a question or a permission puts Claude back to work. */
export function afterInput(s: Fields, data: string): Change {
  if (s.state === 'needs-you' && s.wait === 'ask' && data.length > 0) return { ...same(s), state: 'working', wait: null, reason: null }
  return same(s)
}
