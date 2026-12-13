import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { activeUsage, canBackUp, defaultPreferences, isProvider } from '../shared/profiles'
import type { AccountReport, AccountStatus, Preferences, Profile, Provider, Usage } from '../shared/profiles'

type Settings = Pick<Preferences, 'defaultId' | 'threshold' | 'fallbackId' | 'allowUnreportedBackup'>
interface State extends Preferences {
  readonly clearedAt?: Readonly<Record<string, number>>
}
const userId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)

/** Never interpolate an account label or a path from the renderer into a CLI's home. */
export function profileHome(appHome: string, provider: Provider, id: string): string {
  if (!isProvider(provider)) throw new Error('Choose an available assistant.')
  if (id === provider) {
    const key = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME', grok: 'GROK_HOME' }[provider]
    return resolve(process.env['CLIENT_SESSIONS_' + provider.toUpperCase() + '_DIR'] || process.env[key] || join(homedir(), '.' + provider))
  }
  if (!userId(id)) throw new Error('Invalid account.')
  // Grok appends /leader.sock.daemon. Keep the full UUID compact for macOS's 104-byte socket path.
  if (provider === 'grok') return resolve(appHome, 'g' + Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url'))
  return resolve(appHome, provider, id)
}

function cleanLabel(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(value)) return undefined
  const name = value.trim().normalize()
  return name && name.length <= 48 ? name : undefined
}

function existingLabel(profiles: readonly Profile[], provider: Provider, label: string): boolean {
  return profiles.some(p => p.provider === provider && p.label.toLowerCase() === label.toLowerCase())
}

function cleanUsage(data: unknown, restoreLast = false): Usage | undefined {
  if (!data || typeof data !== 'object') return undefined
  const { usedPercent, observedAt, resetsAt } = data as Usage
  const usage = { usedPercent, observedAt, resetsAt }
  if (restoreLast && observedAt <= Date.now() && resetsAt * 1000 > Date.now()) return activeUsage({usage}, observedAt)
  return activeUsage({ usage })
}

function validThreshold(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 100
}

/** Reconstruct built-ins and allowlist every field as the file can be edited outside the app. */
function restore(data: unknown): State {
  const defaults = defaultPreferences()
  if (!data || typeof data !== 'object') return defaults
  const { profiles: rows, defaultId, threshold, fallbackId, allowUnreportedBackup, clearedAt: rawTimes } = data as Partial<State>
  if (!Array.isArray(rows)) return defaults
  const profiles = [...defaults.profiles]
  const clearedAt: Record<string, number> = {}
  for (const row of rows) {
    if (!row || !isProvider(row.provider)) continue
    const { id, provider } = row
    if (id !== provider && !userId(id)) continue
    const cutoff = rawTimes?.[id]
    if (cutoff && Number.isSafeInteger(cutoff) && cutoff > 0 && cutoff <= Date.now()) clearedAt[id] = cutoff
    const pause = row.backupPaused === true ? { backupPaused: true } : {}
    const sample = cleanUsage(row.usage, true)
    const usage = sample && sample.observedAt > (clearedAt[id] ?? 0) ? sample : undefined
    if (id === provider) {
      const index = profiles.findIndex(profile => profile.id === provider)
      profiles[index] = { ...profiles[index]!, ...pause, ...(usage && { usage }) }
      continue
    }
    const label = cleanLabel(row.label)
    if (!label || profiles.some(p => p.id === id) || existingLabel(profiles, provider, label)) continue
    profiles.push({ id, provider, label, builtin: false, ...pause, ...(usage && { usage }) })
  }
  const selected = profiles.find(p => p.id === defaultId)
  const backup = profiles.find(p => p.id === fallbackId)
  return {
    profiles, clearedAt,
    allowUnreportedBackup: !!(selected && backup && canBackUp(selected, backup) && validThreshold(threshold) && allowUnreportedBackup === true),
    threshold: validThreshold(threshold) ? threshold : defaults.threshold,
    defaultId: selected?.id ?? defaults.defaultId,
    fallbackId: selected && backup && canBackUp(selected, backup) && validThreshold(threshold) ? backup.id : null
  }
}

// Emails and plans are session-only. A background check that only changes status never writes a file.
function stored(state: State): string {
  const profiles = state.profiles.map(({status: _, ...profile}) => profile)
  return JSON.stringify({...state,profiles},null,2) + '\n'
}

/** The main process is the sole writer. Provider sign-ins and transcripts stay in their CLI directories. */
export class Profiles {
  private state: State = defaultPreferences()
  private readonly file: string
  private pending = Promise.resolve()

  constructor(private readonly home: string) {
    this.file = join(home, 'profiles.json')
  }

  async load(): Promise<void> {
    await mkdir(this.home, { recursive: true, mode: 0o700 })
    try {
      this.state = restore(JSON.parse(await readFile(this.file, 'utf8')))
    } catch (error) {
      if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.state = defaultPreferences()
    }
  }

  get(): Preferences {
    const { profiles, defaultId, threshold, fallbackId } = this.state
    return structuredClone({ profiles, defaultId, threshold, fallbackId,
      ...(this.state.allowUnreportedBackup && {allowUnreportedBackup: true}) })
  }

  async add(provider: Provider, label: string): Promise<Profile> {
    if (!isProvider(provider)) throw new Error('Choose an available assistant.')
    const name = cleanLabel(label)
    if (!name) throw new Error('Choose an account name between 1 and 48 characters.')
    const profile = { id: randomUUID(), provider, label: name, builtin: false }
    await this.update(async state => {
      if (existingLabel(state.profiles, provider, name)) throw new Error('Choose a different name for this account.')
      const dir = profileHome(this.home, provider, profile.id)
      await mkdir(dirname(dir), { recursive: true, mode: 0o700 })
      await mkdir(dir, { mode: 0o700 })
      return { ...state, profiles: [...state.profiles, profile] }
    })
    return { ...profile }
  }

  async remove(id: string): Promise<void> {
    await this.update(state => {
      const match = state.profiles.find(p => p.id === id)
      if (!match || match.builtin) throw new Error('Only an account you added can be removed.')
      const { [id]: _, ...clearedAt } = state.clearedAt ?? {}
      return {
        ...state, clearedAt,
        profiles: state.profiles.filter(p => p.id !== id),
        defaultId: state.defaultId === id ? match.provider : state.defaultId,
        allowUnreportedBackup: state.defaultId !== id && state.fallbackId !== id && state.allowUnreportedBackup,
        fallbackId: state.defaultId === id || state.fallbackId === id ? null : state.fallbackId
      }
    })
  }

  async configure({ defaultId, threshold, fallbackId, allowUnreportedBackup }: Settings): Promise<void> {
    await this.update(state => {
      if (!validThreshold(threshold)) throw new Error('Set a whole percentage from 1 to 100.')
      const selected = state.profiles.find(p => p.id === defaultId)
      const backup = state.profiles.find(p => p.id === fallbackId)
      if (!selected) throw new Error('Choose an available account.')
      if (fallbackId !== null && (!backup || !canBackUp(selected, backup))) throw new Error('Choose a different assistant or a second Claude subscription.')
      return { ...state, defaultId, threshold, fallbackId, allowUnreportedBackup: !!backup && allowUnreportedBackup === true }
    })
  }

  checked(id: string, report: AccountReport): Promise<void> {
    return this.applyReading(id, report.usage, report.status)
  }

  record(id: string, usage: Usage): Promise<void> {
    return this.applyReading(id, usage)
  }

  private async applyReading(id: string, usage?: Usage, status?: AccountStatus): Promise<void> {
    const reading = cleanUsage(usage)
    if (!reading && !status) return
    await this.update(state => {
      const current = state.profiles.find(p => p.id === id)
      const cutoff = state.clearedAt?.[id] ?? 0
      const at = status?.checkedAt ?? reading!.observedAt
      if (!current || at <= cutoff || (status && at < (current.status?.checkedAt ?? 0))) return state
      const changed = status?.state === 'signed-out' || (status?.state === 'signed-in' &&
        current.status?.state === 'signed-in' && current.status.email?.toLowerCase() !== status.email?.toLowerCase())
      const last = changed ? undefined : current.usage
      const next = status ? {...current,status} : current
      const { usage: _usage, ...withoutUsage } = next
      // A second tab can redraw a cached value. A direct check is authoritative even
      // after a restart, when another login might have replaced the one in this slot.
      const accept = reading && reading.observedAt > cutoff && status?.state !== 'signed-out' &&
        (!last || (reading.observedAt >= last.observedAt &&
          (status?.state === 'signed-in' || last.resetsAt !== reading.resetsAt || reading.usedPercent >= last.usedPercent)))
      const { backupPaused: _, ...available } = withoutUsage
      const updated = accept ? {...available,usage:reading} : changed ? withoutUsage : next
      if (updated === current) return state
      return {
        ...state, profiles:state.profiles.map(p=>p.id===id ? updated : p),
        ...(changed && {clearedAt:{...state.clearedAt,[id]:at - (accept ? 1 : 0)}})
      }
    })
  }

  /** A new login or a hard error invalidates earlier readings, including replays from an older host. */
  async clearUsage(id: string, pauseBackup = false): Promise<void> {
    const now = Date.now()
    await this.update(state => {
      if (!state.profiles.some(p => p.id === id)) return state
      return {
        ...state, clearedAt: { ...state.clearedAt, [id]: now },
        profiles: state.profiles.map(p => {
          if (p.id !== id) return p
          const { usage: _, backupPaused: _paused, status: _status, ...rest } = p
          return pauseBackup ? { ...rest, backupPaused: true } : rest
        })
      }
    })
  }

  // A status update can arrive while the user is changing accounts. Serialize both the change and its save.
  private update(change: (state: State) => State | Promise<State>): Promise<void> {
    const save = this.pending.then(async () => {
      const next = await change(this.state)
      if (next === this.state) return
      const data = stored(next)
      if (data === stored(this.state)) {
        this.state = next
        return
      }
      const tmp = this.file + '.' + randomUUID() + '.tmp'
      await writeFile(tmp, data, { mode: 0o600, flag: 'wx' })
      try {
        await rename(tmp, this.file)
      } catch (error) {
        await unlink(tmp).catch(() => undefined)
        throw error
      }
      this.state = next
    })
    this.pending = save.catch(() => undefined)
    return save
  }
}

/** The CLI owns authentication. Only the weekly reading leaves this process. */
export async function grokUsage(command: string, home: string): Promise<Usage | undefined> {
  if (!command || command.includes('\0') || !home || home.includes('\0')) return undefined
  // A login change while the command is running must invalidate this in-flight reading.
  const observedAt = Date.now()
  const { HOME, USER, LANG, PATH, TMPDIR } = process.env
  return new Promise(resolve => {
    const child = execFile(command, ['usage', '--json'], {
      env: { HOME, USER, LANG, PATH, TMPDIR, GROK_HOME: home },
      timeout: 15_000, maxBuffer: 128 * 1024, killSignal: 'SIGKILL'
    }, (error, output) => {
      if (error) return resolve(undefined)
      try {
        const result = JSON.parse(output)
        if (result?.status !== 'ok' || result.partialFailure !== null || result.period !== 'weekly') return resolve(undefined)
        const resetsAt = typeof result.resetsAt === 'string' ? Math.floor(Date.parse(result.resetsAt) / 1000) : result.resetsAt
        resolve(cleanUsage({ usedPercent: result.usedPercent, resetsAt, observedAt }))
      } catch {
        resolve(undefined)
      }
    })
    child.stdin?.end()
  })
}
