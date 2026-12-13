// Every background host the app talks to, as one. This version's host runs the sessions the app
// starts; a host from before the app's last update keeps running the sessions that were open then
// (stopping it would stop them), so the app talks to it too: its sessions are in the same list,
// marked `stale`, and move onto this version when they are restarted. A host from before with
// nothing left open is stopped.

import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Hello, StartRequest } from '../host/protocol'
import { hostDir, socketPath } from '../host/protocol'
import { seqKey } from '../shared/projects'
import type { LiveSession, Project, Step } from '../shared/types'
import { isFolder } from './folders'
import { HostClient } from './host-client'
import type { HostEvents } from './host-client'
import { patchLegacyHook } from './legacy-hook'
import { profileHome } from './profiles'
import { restartRequest } from './restart'

/**
 * A name for the host's code as built: a hash of its entry file and the chunks beside it. It
 * changes only when that code does, so an update to the window alone keeps the running host.
 */
export function hostBuild(script: string): string {
  const hash = createHash('sha256')
  const dir = dirname(script)
  const chunks = join(dir, 'chunks')
  const files = [script, ...(existsSync(chunks) ? readdirSync(chunks).sort().map((n) => join(chunks, n)) : [])]
  for (const file of files) hash.update(file.slice(dir.length)).update(readFileSync(file))
  return hash.digest('hex').slice(0, 10)
}

export interface HostsOptions {
  /** The app's folder. */
  readonly home: string
  /** This version's host code; null connects only (tests start the hosts themselves). */
  readonly script: string | null
  /** The build of that code; null runs the host in the app's folder itself, as the apps before builds did. */
  readonly build: string | null
  /** How long an older host gets to answer before the app goes on without it (4 s when left out). */
  readonly answerMs?: number
}

const open = (s: LiveSession): boolean => s.state !== 'ended'
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const ANSWER_MS = 4000

/** `work`, or 'late' when it takes longer than `ms`. */
function within<T>(ms: number, work: Promise<T>): Promise<T | 'late'> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ms)))
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** True when the host that wrote `dir`/host.pid still runs. */
async function hostAlive(dir: string): Promise<boolean> {
  const pid = Number((await readFile(join(dir, 'host.pid'), 'utf8').catch(() => '')).trim())
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // No such process (or one that isn't ours).
    return false
  }
}

export class Hosts extends EventEmitter<HostEvents> {
  private readonly current: HostClient
  /** The hosts from before the last update that still have sessions open, by their folder. */
  private readonly older = new Map<string, HostClient>()
  /** Each host's sessions, as it last gave them. */
  private readonly lists = new Map<HostClient, LiveSession[]>()
  /** Which host has which session. */
  private readonly owner = new Map<string, HostClient>()
  /** The sessions being restarted right now (a second click does nothing). */
  private readonly restarting = new Set<string>()
  private projects: readonly Project[] = []

  constructor(private readonly options: HostsOptions) {
    super()
    const { home, script, build } = options
    this.current = new HostClient(hostDir(home, build), script === null ? null : { script, home, build })
    this.wire(this.current)
  }

  /** Connects to this version's host (starting it if needed) and to the older ones still running. */
  async open(): Promise<Hello> {
    const hello = await this.current.open()
    await this.adopt()
    return hello
  }

  close(): void {
    for (const client of this.clients()) client.close()
  }

  /** Every session of every host, oldest first. */
  async list(): Promise<LiveSession[]> {
    this.lists.set(this.current, await this.current.list())
    for (const client of [...this.older.values()]) {
      const list = await client.list().catch(() => null)
      if (list === null) this.forget(client)
      else this.lists.set(client, list)
    }
    return this.merged()
  }

  snapshot(id: string): Promise<{ data: string; end: number } | null> {
    return this.of(id).snapshot(id)
  }
  steps(id: string): Promise<Step[] | null> {
    return this.of(id).steps(id)
  }
  input(id: string, data: string): void {
    this.of(id).input(id, data)
  }
  chat(id: string, thread: string, text: string | null, end: number): Promise<boolean> {
    return this.of(id).chat(id, thread, text, end)
  }
  relaunch(id: string): void {
    this.of(id).relaunch(id)
  }
  resize(id: string, cols: number, rows: number): void {
    this.of(id).resize(id, cols, rows)
  }
  closeSession(id: string): Promise<void> {
    return this.of(id).closeSession(id)
  }

  /** Starts a session on this version's host, numbered among the sessions of every host. */
  async start(request: StartRequest): Promise<LiveSession> {
    const all = await this.list()
    // A conversation that is already open, on whichever host, is shown instead of opened twice.
    const already = request.resume === undefined ? undefined : all.find((s) => s.claudeId === request.resume && (s.profileId ?? 'claude') === (request.profileId ?? request.provider ?? 'claude') && open(s))
    if (already) return already
    const replaced = request.replaces === undefined ? undefined : all.find((s) => s.id === request.replaces && !open(s))
    const elsewhere = replaced !== undefined && this.of(replaced.id) !== this.current
    const key = (folder: string): string => seqKey(folder, this.projects)
    const seq = request.seq ?? replaced?.seq ?? Math.max(0, ...all.filter((s) => key(s.cwd) === key(request.cwd)).map((s) => s.seq)) + 1
    const { replaces, ...rest } = request
    const made = await this.current.start({ ...rest, seq, ...(replaces !== undefined && !elsewhere ? { replaces } : {}) })
    // The ended session it takes the place of sits on an older host: that one drops it.
    if (replaced && elsewhere) await this.of(replaced.id).closeSession(replaced.id).catch(() => undefined)
    return made
  }

  /**
   * Stops a session and picks its conversation up again on this version's host, with its name and
   * number: what moves a session from before an update onto the new version.
   */
  async restart(id: string): Promise<LiveSession> {
    if (this.restarting.has(id)) throw new Error('It is already being restarted.')
    this.restarting.add(id)
    try {
      const session = (await this.list()).find((s) => s.id === id)
      if (!session) throw new Error('That session is no longer open.')
      // Checked before anything stops: a session whose folder is away (its drive) is left running.
      if (!(await isFolder(session.cwd))) throw new Error(`"${session.cwd}" can't be reached (is its drive connected?), so the session was left as it is.`)
      const { provider = 'claude', profileId = provider } = session
      if (profileId !== provider && !(await isFolder(profileHome(this.options.home, provider, profileId)))) {
        throw new Error('The account folder is missing. Your session is still open.')
      }
      await this.of(id).closeSession(id)
      // Claude gets a moment to stop and finish writing its conversation before it is read again.
      await pause(400)
      return await this.current.start({ ...restartRequest(session), seq: session.seq })
    } finally {
      this.restarting.delete(id)
    }
  }

  /** A name goes to every host: each keeps the names in memory and writes them all back. */
  async rename(claudeId: string, name: string | null): Promise<void> {
    await Promise.all(this.clients().map((client) => (client === this.current ? client.rename(claudeId, name) : client.rename(claudeId, name).catch(() => undefined))))
  }

  async setProjects(projects: readonly Project[]): Promise<void> {
    this.projects = projects
    await Promise.all(this.clients().map((client) => (client === this.current ? client.setProjects(projects) : client.setProjects(projects).catch(() => undefined))))
  }

  /** Stops every session and every host. */
  async shutdown(): Promise<void> {
    for (const client of [...this.older.values()]) await this.retire(client)
    await this.current.shutdown()
  }

  private clients(): HostClient[] {
    return [this.current, ...this.older.values()]
  }

  private of(id: string): HostClient {
    return this.owner.get(id) ?? this.current
  }

  /** Finds the hosts from before this version: keeps the ones with sessions open, stops and clears the rest. */
  private async adopt(): Promise<void> {
    const { home, build } = this.options
    const answerMs = this.options.answerMs ?? ANSWER_MS
    const here = hostDir(home, build)
    const builds = await readdir(join(home, 'hosts')).catch(() => [] as string[])
    for (const dir of [home, ...builds.map((name) => join(home, 'hosts', name))]) {
      if (dir === here || this.older.has(dir)) continue
      const client = new HostClient(dir, null)
      const list = existsSync(socketPath(dir)) ? await within(answerMs, client.open().then(() => client.list()).catch(() => null)) : null
      if (list === 'late') {
        // It is there but doesn't answer (stopped, or stuck): left alone, and looked at again next launch.
        console.error('[hosts] an older host did not answer, leaving it alone:', dir)
        client.close()
        continue
      }
      if (list !== null && list.some(open)) {
        this.older.set(dir, client)
        this.lists.set(client, list)
        this.wire(client)
        // The host in the app's folder itself is from before the app knew about background agents.
        if (dir === home) await patchLegacyHook(home).catch((err: unknown) => console.error('[hosts] could not update the old hook script:', err))
        continue
      }
      // Nothing open on it: it is stopped (and clears its own folder as it goes).
      if (list !== null) await within(answerMs, client.shutdown().catch(() => undefined))
      client.close()
      // Nothing answers and the host that made the folder is gone: a leftover, cleared. (One that
      // still runs, or is only now starting, keeps its folder.)
      if (dir !== home && list === null && !(await hostAlive(dir))) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private wire(client: HostClient): void {
    client.on('changed', (list) => {
      if (client !== this.current && !this.older.has(client.dir)) return
      this.lists.set(client, list)
      // Its last session is gone: an older host has nothing left to do.
      if (client !== this.current && !list.some(open)) void this.retire(client)
      this.emit('changed', this.merged())
    })
    client.on('data', (id, data, end) => this.emit('data', id, data, end))
    client.on('step', (id, step) => this.emit('step', id, step))
    client.on('needsYou', (session) => this.emit('needsYou', client === this.current ? session : { ...session, stale: true }))
    client.on('lost', () => {
      if (client === this.current) return void this.emit('lost')
      // An older host went away, and its sessions with it.
      if (!this.older.has(client.dir)) return
      this.forget(client)
      this.emit('changed', this.merged())
    })
  }

  private forget(client: HostClient): void {
    this.older.delete(client.dir)
    this.lists.delete(client)
    client.close()
  }

  private async retire(client: HostClient): Promise<void> {
    this.older.delete(client.dir)
    this.lists.delete(client)
    await client.shutdown().catch(() => undefined)
    client.close()
  }

  private merged(): LiveSession[] {
    this.owner.clear()
    const all: LiveSession[] = []
    for (const [client, list] of this.lists) {
      for (const s of list) {
        this.owner.set(s.id, client)
        all.push(client === this.current ? s : { ...s, stale: true })
      }
    }
    return all.sort((a, b) => a.startedAt - b.startedAt)
  }
}
