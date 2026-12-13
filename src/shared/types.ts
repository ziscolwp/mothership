import type { Provider, Usage } from './profiles'

export interface AccountRef {
  readonly provider?: Provider
  readonly profileId?: string
}

/**
 * starting: Claude is launching. ready: waiting for your first prompt. working: Claude is on a turn.
 * needs-you: it finished its turn or asks for permission or input. shell: Claude has exited and the
 * tab is a plain terminal in the same folder (Claude can be started in it again). ended: the
 * terminal itself has closed.
 */
export type SessionState = 'starting' | 'ready' | 'working' | 'needs-you' | 'shell' | 'ended'

/**
 * What a session waits for. turn: its turn ended, there is work to look at. question: its turn
 * ended on a question to you. ask: it stopped mid-turn for a permission or a choice. background:
 * its turn ended but agents it started still run, and wake it when they finish (it is "working").
 */
export type WaitKind = 'turn' | 'question' | 'ask' | 'background'

/** A session running in one of the app's terminals. */
export interface LiveSession extends AccountRef {
  /** Set once a native thread ID is known (Codex assigns its own). */
  readonly linked?: boolean
  readonly usage?: Usage | null
  readonly usageAt?: number
  /** The app's own id for the terminal tab. */
  readonly id: string
  /** The folder Claude runs in. */
  readonly cwd: string
  /** Claude Code's conversation id (what `claude --resume` takes). */
  readonly claudeId: string
  /** #1, #2… among the sessions the app started in this folder, so two never look alike. */
  readonly seq: number
  /** The name you gave it; wins over every automatic one. */
  readonly name: string | null
  /** Claude Code's own title for the conversation (a /rename, else the one it makes up). */
  readonly title: string | null
  readonly firstPrompt: string | null
  readonly state: SessionState
  readonly wait: WaitKind | null
  /** What it says while it needs you ("Finished its turn", "Claude needs your permission to use Bash"). */
  readonly reason: string | null
  readonly startedAt: number
  readonly changedAt: number
  readonly exitCode: number | null
  /** What it is doing right now, while it works ("Running npm test"). Left out by older hosts. */
  readonly activity?: string | null
  /** The start of what it last said, once its turn ends. Left out by older hosts. */
  readonly said?: string | null
  /** What a finished turn left running that doesn't report back ("2 commands and 1 monitor"). */
  readonly running?: string | null
  /** It runs on the background host from before the app's last update (set by the app, not the host). */
  readonly stale?: boolean
  /** You have looked at it since it last changed (set by the app, not the host). */
  readonly seen?: boolean
}

/** One thing a session did, for its Activity list. */
export interface Step {
  /** Its number in the session, counting up from 1: steps keep it when older ones are dropped. */
  readonly n: number
  readonly at: number
  /** "Ran npm test", "Read grid.png". */
  readonly label: string
  /** The subagent that did it (its type), or null for the conversation itself. */
  readonly agent: string | null
  /** An image it looked at or was handed back: a file on disk, shown as a thumbnail. */
  readonly image: string | null
  /** The host saved this picture or observed its completed read. Required outside the project. */
  readonly confirmed?: boolean
}

/** A task still running in the background when a turn ends (from Claude Code's Stop event). */
export interface BackgroundTask {
  /** For an agent, its `agent_id`. */
  readonly id?: string
  readonly type?: string
  readonly status?: string
  readonly description?: string
  readonly agent_type?: string
  readonly name?: string
}

/** A past Claude Code conversation, read from its transcript. */
export interface HistoryEntry extends AccountRef {
  readonly profileLabel?: string
  readonly claudeId: string
  readonly cwd: string
  readonly name: string | null
  readonly title: string | null
  readonly firstPrompt: string | null
  /** Time of the last line, in ms. */
  readonly lastAt: number
}

/**
 * A folder of a client, as it is on disk: a video (`Video 3`, `41`) or any other folder (`Base`,
 * `References`). Its sessions run in the folder itself. A client with no folders inside is listed
 * as one of these too, for its own folder.
 */
export interface Project {
  /** The folder (`…/mesa/Wren/Video 2`), exactly as it is on disk. */
  readonly path: string
  /** The folder's name, trimmed (`Video 2`, `2`, `Base`). */
  readonly name: string
  /** What it is called on screen: `Video 2` for a numbered folder, else the folder name. */
  readonly title: string
  /** A folder named as a video (`Video 3`, `41`), or any other folder of the client. */
  readonly kind: 'video' | 'folder'
  /** The client: the folder it sits in (`Wren`), trimmed. */
  readonly client: string
  readonly clientPath: string
  /** The agency folder the client sits in (`mesa`), trimmed, or null. */
  readonly agency: string | null
  /** The watched folder it is under. */
  readonly root: string
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string }

/** What Claude Code hands a hook on stdin (only the fields the app reads). */
export interface HookInput {
  readonly usedPercent?: number
  readonly resetsAt?: number
  readonly error?: string
  readonly hook_event_name?: string
  readonly session_id?: string
  readonly transcript_path?: string
  readonly cwd?: string
  readonly prompt?: string
  readonly message?: string
  readonly notification_type?: string
  /** On SessionStart: startup, resume, clear or compact. */
  readonly source?: string
  /** On SessionEnd: clear and resume mean another conversation follows in the same Claude. */
  readonly reason?: string
  readonly tool_name?: string
  readonly tool_input?: Record<string, unknown>
  readonly tool_response?: unknown
  /** Set when the event comes from inside a subagent. */
  readonly agent_id?: string
  readonly agent_type?: string
  /** On Stop: the text of what Claude said last. */
  readonly last_assistant_message?: string
  /** On the app's own ClaudeExit: how the claude process ended. */
  readonly exit_code?: number
  /** On Stop and SubagentStop: what still runs in the background. */
  readonly background_tasks?: readonly BackgroundTask[]
}
