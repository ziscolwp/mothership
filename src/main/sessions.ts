// One interactive terminal per tab. Assistant-specific adapters supply native events.
import { randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { IPty } from 'node-pty'
import { spawn } from 'node-pty'
import { describeTool, imageOf, imagesIn } from '../shared/activity'
import { afterHook, afterInput, CLAUDE_EXIT } from '../shared/state'
import { chatBytes } from '../shared/chatInput'
import type { Change } from '../shared/state'
import { conversationKey } from '../shared/names'
import { isProvider, providerName } from '../shared/profiles'
import type { AccountRef, HookInput, LiveSession, Step } from '../shared/types'
import { isFolder } from './folders'
import type { HookFiles } from './hooks'
import { launchCommand, relaunchLine } from './shell'
import type { Store } from './store'
import { headOf, titleOf } from './transcripts'
import { appHome } from './paths'
import { profileHome } from './profiles'
import { assistantEnv, assistantProgram, inProject, readWeekly, sessionImages } from './providerLaunch'
import { SessionShots } from './sessionShots'
import { monitor } from './sessionMonitor'
import type { Monitor } from './sessionMonitor'

/** `<projects>/<any folder>/<id>.jsonl`, or null. */
async function findTranscript(projects: string, claudeId: string): Promise<string | null> {
  const folders = await readdir(projects, { withFileTypes: true }).catch(() => [])
  for (const f of folders) {
    if (!f.isDirectory()) continue
    const path = join(projects, f.name, `${claudeId}.jsonl`)
    if (await stat(path).then(() => true, () => false)) return path
  }
  return null
}

/** How much of each terminal's output is kept for showing it again (its last part). */
const KEEP = 2 * 1024 * 1024
/** How many steps of a session's Activity list are kept (its latest). */
const KEEP_STEPS = 400
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Running {
  info: LiveSession
  pty: IPty | null
  output: string
  /** Every character ever written, so the window can tell what it has already shown. */
  end: number
  transcript: string | null
  /** What it did, oldest first: its Activity list. */
  steps: Step[]
  /** How many steps it ever had, for their numbers. */
  stepCount: number
  readonly shots: SessionShots
  monitor?: Monitor
}

export interface SessionEvents {
  changed: []
  data: [id: string, data: string, end: number]
  /** A session just started needing you. */
  needsYou: [session: LiveSession]
  /** A session did one more thing (a tool call, a picture). */
  step: [id: string, step: Step]
}

export interface StartOptions extends AccountRef {
  readonly cwd: string
  readonly resume?: string
  readonly name?: string | null
  /** An ended session this one takes the place of (a Resume): it keeps that session's #n. */
  readonly replaces?: string
  /** Its #n, when the app picked one (it counts across every host); else the next free one here. */
  readonly seq?: number
}

/** The shell a tab runs: yours. */
const userShell = (): string => process.env['CLIENT_SESSIONS_SHELL'] ?? process.env['SHELL'] ?? '/bin/zsh'

/** You have talked in it: there is a conversation to pick up again. */
export const talkedIn = (s: Pick<LiveSession, 'firstPrompt' | 'title'>): boolean => s.firstPrompt !== null || s.title !== null

export class Sessions extends EventEmitter<SessionEvents> {
  private readonly running = new Map<string, Running>()

  constructor(
    private readonly hooks: HookFiles,
    private readonly store: Store,
    /** Claude Code's transcripts folder, for a resumed conversation's title and first prompt. */
    private readonly transcripts: string | null = null,
    /** What sessions are numbered by (#1, #2…): their project, else their folder. */
    private readonly seqKey: (folder: string) => string = (folder) => folder,
    private readonly now: () => number = Date.now
  ) {
    super()
  }

  list(): LiveSession[] {
    return [...this.running.values()].map((r) => r.info).sort((a, b) => a.startedAt - b.startedAt)
  }

  snapshot(id: string): { data: string; end: number } | null {
    const r = this.running.get(id)
    return r ? { data: r.output, end: r.end } : null
  }

  /** What the session did so far (its latest steps), oldest first. */
  steps(id: string): Step[] {
    return [...(this.running.get(id)?.steps ?? [])]
  }

  /** Starts Claude in `cwd`, a new conversation or `resume`d one. */
  async start({ cwd, resume, name, replaces, seq, provider = 'claude', profileId = provider }: StartOptions): Promise<LiveSession> {
    if (!isProvider(provider)) throw new Error('Choose an installed assistant.')
    const home = profileHome(appHome(), provider, profileId)
    const command = assistantProgram(provider)
    if (profileId !== provider && !(await isFolder(home))) throw new Error('This account folder is missing. Add the account again.')
    if (!(await isFolder(cwd))) throw new Error(`"${cwd}" isn't a folder (is its drive connected?).`)
    if (resume !== undefined && !UUID.test(resume)) throw new Error('That conversation id is not valid.')
    const open = this.list().find((s) => resume !== undefined && s.claudeId === resume && (s.profileId ?? 'claude') === profileId && s.state !== 'ended')
    if (open) return open
    const old = replaces === undefined ? undefined : this.running.get(replaces)
    const takeOver = old !== undefined && old.info.state === 'ended' ? old : undefined
    const id = `t-${randomBytes(5).toString('hex')}`
    const claudeId = resume ?? randomUUID()
    const key = conversationKey({claudeId,profileId})
    if (name) await this.store.setName(key, name)
    const at = this.now()
    const info: LiveSession = {
      id,
      cwd,
      claudeId,
      provider, profileId, linked: Boolean(resume),
      seq: seq ?? takeOver?.info.seq ?? Math.max(0, ...this.list().filter((s) => this.seqKey(s.cwd) === this.seqKey(cwd)).map((s) => s.seq)) + 1,
      name: this.store.nameOf(key),
      title: null,
      firstPrompt: null,
      state: 'starting',
      wait: null,
      reason: null,
      startedAt: at,
      changedAt: at,
      exitCode: null,
      activity: null,
      said: null,
      running: null
    }
    const r: Running = { info, pty: null, output: '', end: 0, transcript: null, steps: [], stepCount: 0, shots: new SessionShots(join(this.hooks.shots, id)) }
    const shell = userShell()
    const named = Boolean(name)
    const pty = spawn(shell, ['-l', '-i', '-c', launchCommand(resume !== undefined, named, provider)], {
      name: 'xterm-256color',
      cols: 120,
      rows: 32,
      cwd,
      env: {
        ...assistantEnv(provider, home, true),
        CLIENT_SESSIONS_CWD: cwd,
        CLIENT_SESSIONS_PROGRAM: command,
        CLIENT_SESSIONS_LABEL: providerName(provider),
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        CLIENT_SESSIONS_TAB: id,
        CLIENT_SESSIONS_EVENTS: this.hooks.events,
        CLIENT_SESSIONS_SETTINGS: this.hooks.settings,
        CLIENT_SESSIONS_KIT: this.hooks.kit,
        CLIENT_SESSIONS_USER_SHELL: shell,
        CLIENT_SESSIONS_CLAUDE: assistantProgram('claude'),
        CLIENT_SESSIONS_CLAUDE_ID: claudeId,
        ...(named && name ? { CLIENT_SESSIONS_NAME: name } : {})
      }
    })
    if (takeOver) this.close(takeOver.info.id)
    this.running.set(id, r)
    r.pty = pty
    this.connect(r, home, command, resume)
    pty.onData((data) => {
      r.monitor?.data?.(data)
      r.end += data.length
      r.output = (r.output + data).slice(-KEEP)
      this.emit('data', id, data, r.end)
    })
    pty.onExit(({ exitCode }) => {
      r.monitor?.close()
      r.pty = null
      this.update(r, { state: 'ended', wait: null, reason: null, exitCode })
    })
    this.emit('changed')
    if (resume !== undefined && provider === 'claude') void this.loadPast(r, resume, profileId === provider ? this.transcripts : join(home, 'projects'))
    return info
  }

  private connect(r: Running, home: string, command: string, resume?: string): void {
    const open = (): boolean => this.running.get(r.info.id) === r && r.pty !== null
    r.monitor = monitor({ session: r.info, home, command, resume,
      onHook: (input, replay, confirmed) => {
        if (!open()) return
        if (replay) this.note(r, input, confirmed)
        else this.hook(r.info.id, input, confirmed)
      },
      onUnlink: () => {
        if (!open()) return
        this.update(r, { linked: false, claudeId: randomUUID(), title: null, firstPrompt: null,
          name: null, state: 'ready', wait: null, activity: null, said: null, reason: null, running: null })
      },
      onThread: (id, title, firstPrompt) => {
        if (!open() || !UUID.test(id)) return
        const key = conversationKey({claudeId:id,profileId:r.info.profileId})
        const name = r.info.linked ? this.store.nameOf(key) : r.info.name ?? this.store.nameOf(key)
        if (!r.info.linked && id !== r.info.claudeId && name) void this.store.setName(key, name).catch(() => undefined)
        this.update(r, { claudeId: id, linked: true, name, title, firstPrompt: firstPrompt ?? r.info.firstPrompt })
      },
      onUsage: (usage) => {
        if (open()) this.update(r, { usage, usageAt: usage.observedAt })
      }
    })
  }

  /** A resumed conversation shows its title and first prompt at once, from its transcript. */
  private async loadPast(r: Running, claudeId: string, dir: string | null): Promise<void> {
    if (dir === null) return
    const path = await findTranscript(dir, claudeId)
    if (!path || this.running.get(r.info.id) !== r) return
    r.transcript ??= path
    const head = await stat(path).then(info => headOf(path, info.size)).catch(() => null)
    if (head?.firstPrompt && r.info.firstPrompt === null) this.update(r, { firstPrompt: head.firstPrompt })
    await this.refreshTitle(r)
  }

  input(id: string, data: string): void {
    const r = this.running.get(id)
    if (!r?.pty) return
    r.pty.write(data)
    this.apply(r, afterInput(r.info, data))
  }

  /** Check the live state and the exact screen the user saw, on the same tick as the write. */
  chat(id: string, thread: string, text: string | null, end: number): boolean {
    const r = this.running.get(id)
    if (!r?.pty || r.info.claudeId !== thread || (text !== null && end !== r.end)) return false
    const bytes = chatBytes(r.info, text)
    if (!bytes) return false
    r.pty.write(bytes)
    return true
  }

  /**
   * Starts Claude again in the terminal it left behind, by typing the command there: its
   * conversation picked up, or the same empty one when you never sent it a prompt.
   */
  relaunch(id: string): void {
    const r = this.running.get(id)
    if (!r?.pty || r.info.state !== 'shell') return
    // Ctrl+U first: whatever is half typed at the prompt goes.
    const { provider = 'claude', profileId = provider, claudeId } = r.info
    const resume = provider === 'codex' ? Boolean(r.info.linked) : talkedIn(r.info)
    this.connect(r, profileHome(appHome(),provider,profileId), assistantProgram(provider), resume ? claudeId : undefined)
    r.pty.write(`\x15${relaunchLine(userShell(), claudeId, resume, provider)}\r`)
  }

  resize(id: string, cols: number, rows: number): void {
    const r = this.running.get(id)
    if (r?.pty && cols > 0 && rows > 0) r.pty.resize(Math.floor(cols), Math.floor(rows))
  }

  /** Stops Claude if it still runs, and forgets the session. */
  close(id: string): void {
    const r = this.running.get(id)
    if (!r) return
    this.running.delete(id)
    r.monitor?.close()
    r.pty?.kill()
    void r.shots.close()
    this.emit('changed')
  }

  stopAll(): void {
    for (const id of [...this.running.keys()]) this.close(id)
  }

  /** Sessions Claude is working in (a quit would interrupt them). */
  workingCount(): number {
    return this.list().filter((s) => s.state === 'working').length
  }

  /** A name changed in the store: show it on the live sessions of that conversation. */
  renamed(claudeId: string): void {
    for (const r of this.running.values()) if (conversationKey(r.info) === claudeId) this.update(r, { name: this.store.nameOf(claudeId) })
  }

  /** One hook event from the events folder. */
  hook(tab: string, input: HookInput, confirmed = false): void {
    const r = this.running.get(tab)
    if (!r) return
    const event = input.hook_event_name
    if (event === 'WeeklyUsage') {
      const usage = readWeekly(input, this.now())
      if (r.info.provider === 'claude' && usage && (!r.info.usage || r.info.usage.usedPercent !== usage.usedPercent || r.info.usage.resetsAt !== usage.resetsAt)) {
        this.update(r, { usage, usageAt: usage.observedAt })
      }
      return
    }
    if (event === 'StopFailure' && (input.error === 'rate_limit' || input.error === 'authentication_failed')) this.update(r, { usage: null, usageAt: this.now() })
    if (event === 'Stop' || event === 'SessionStart') r.monitor?.refresh?.()
    if (event === CLAUDE_EXIT) { r.monitor?.close(); r.monitor = undefined }
    // A /clear starts another conversation in the same tab: follow its id and name.
    if (r.info.provider === 'claude' && !input.agent_id && input.session_id && UUID.test(input.session_id) && input.session_id !== r.info.claudeId) {
      this.update(r, { claudeId: input.session_id, name: this.store.nameOf(conversationKey({claudeId:input.session_id,profileId:r.info.profileId})), title: null, firstPrompt: null })
    }
    // A subagent's events carry its own transcript: the conversation's is the one without an agent.
    if (r.info.provider === 'claude' && input.transcript_path && !input.agent_id) r.transcript = input.transcript_path
    // Claude has exited (how, for the line above the terminal), or runs again in the terminal it left.
    if (input.hook_event_name === CLAUDE_EXIT) this.update(r, { exitCode: typeof input.exit_code === 'number' ? input.exit_code : null })
    else if (input.hook_event_name === 'SessionStart' && r.info.exitCode !== null) this.update(r, { exitCode: null })
    this.note(r, input, confirmed)
    this.apply(r, afterHook(r.info, input))
    if (r.transcript) void this.refreshTitle(r)
  }

  /** A tool call, or the pictures a tool handed back, goes on the session's Activity list. */
  private note(r: Running, input: HookInput, confirmed = false): void {
    const tool = input.tool_name ?? ''
    const agent = input.agent_id ? (input.agent_type ?? 'agent') : null
    const path = imageOf(tool, input.tool_input)
    const external = path && !inProject(r.info.cwd, path)
    if (input.hook_event_name === 'PreToolUse' && tool !== '') {
      this.addStep(r, { label: describeTool(tool, input.tool_input), agent, image: external && !confirmed ? null : path, confirmed })
    }
    if (input.hook_event_name === 'Stop' && input.last_assistant_message) {
      for (const path of sessionImages(r.info.cwd, input.last_assistant_message)) {
        if (r.steps.at(-1)?.image !== path) this.addStep(r, { label: basename(path), agent, image: path })
      }
    }
    if (input.hook_event_name === 'PostToolUse') {
      if (path && external && r.info.provider === 'claude') {
        this.addStep(r, { label: basename(path), agent, image: path, confirmed: true })
      }
      for (const image of imagesIn(input.tool_response)) {
        void r.shots.save(image.mime, image.base64).then(file => {
          if (file && this.running.get(r.info.id) === r) {
            this.addStep(r, { label: `Picture from ${describeTool(tool)}`, agent, image: file, confirmed: true })
          }
        })
      }
    }
  }

  private addStep(r: Running, what: Omit<Step, 'n' | 'at'>): void {
    const step: Step = { n: ++r.stepCount, at: this.now(), ...what }
    r.steps.push(step)
    const dropped = r.steps.splice(0, Math.max(0, r.steps.length - KEEP_STEPS))
    // A saved picture goes when its step does.
    for (const old of dropped) if (old.image) void r.shots.drop(old.image)
    this.emit('step', r.info.id, step)
  }

  private async refreshTitle(r: Running): Promise<void> {
    if (!r.transcript) return
    const title = await titleOf(r.transcript)
    if (title !== null && title !== r.info.title && this.running.get(r.info.id) === r) this.update(r, { title })
  }

  private apply(r: Running, change: Change): void {
    const { notify, ...fields } = change
    const moved =
      fields.state !== r.info.state ||
      fields.reason !== r.info.reason ||
      fields.wait !== r.info.wait ||
      fields.firstPrompt !== r.info.firstPrompt ||
      fields.activity !== (r.info.activity ?? null) ||
      fields.said !== (r.info.said ?? null) ||
      fields.running !== (r.info.running ?? null)
    if (moved) this.update(r, fields)
    if (notify) this.emit('needsYou', r.info)
  }

  private update(r: Running, fields: Partial<LiveSession>): void {
    const stateMoved = fields.state !== undefined && fields.state !== r.info.state
    r.info = { ...r.info, ...fields, changedAt: stateMoved ? this.now() : r.info.changedAt }
    this.emit('changed')
  }
}
