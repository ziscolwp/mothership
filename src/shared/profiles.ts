// Profile metadata is safe to send to the window. Each CLI retains its own login.
export const PROVIDERS = ['claude', 'codex', 'grok'] as const
export type Provider = (typeof PROVIDERS)[number]

export interface Usage {
  readonly usedPercent: number
  /** Unix seconds, as reported by the weekly limit window. */
  readonly resetsAt: number
  /** When Mothership saw this reading, in milliseconds. */
  readonly observedAt: number
}

/** Rechecked with the installed assistant. Identity is never serialized to profiles.json. */
export interface AccountStatus {
  readonly state: 'signed-in' | 'signed-out' | 'unknown' | 'missing'
  readonly checkedAt: number
  readonly email?: string
  readonly plan?: string
  readonly fiveHour?: Usage
}

export interface AccountReport {
  readonly status: AccountStatus
  readonly usage?: Usage
}

export interface Profile {
  readonly id: string
  readonly provider: Provider
  readonly label: string
  readonly builtin: boolean
  readonly status?: AccountStatus
  readonly usage?: Usage
  readonly backupPaused?: boolean
}

export interface Preferences {
  readonly profiles: readonly Profile[]
  readonly defaultId: string
  readonly threshold: number
  readonly fallbackId: string | null
  readonly allowUnreportedBackup?: boolean
}

export function isProvider(value: unknown): value is Provider {
  return PROVIDERS.some(name => name === value)
}

export function providerName(provider: Provider): string {
  return { claude: 'Claude', codex: 'Codex', grok: 'Grok' }[provider]
}

export function defaultPreferences(): Preferences {
  return {
    profiles: PROVIDERS.map(provider => ({ id: provider, provider, label: 'Main', builtin: true })),
    defaultId: 'claude',
    threshold: 95,
    fallbackId: null
  }
}

const HALF_HOUR = 30 * 60_000

/** A weekly reading is a snapshot. Never carry it over a reset or assume unknown means 0%. */
export function activeUsage(profile: Pick<Profile, 'usage'>, now = Date.now()): Usage | undefined {
  const usage = profile.usage
  if (!usage) return undefined
  const { usedPercent, resetsAt, observedAt } = usage
  if (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) return undefined
  if (!Number.isSafeInteger(observedAt) || observedAt > now || now - observedAt >= HALF_HOUR) return undefined
  if (!Number.isSafeInteger(resetsAt) || resetsAt * 1000 <= now || resetsAt * 1000 - observedAt > 7 * 86_400_000) return undefined
  return usage
}

export function canBackUp(selected: Profile, backup: Profile): boolean {
  return selected.id !== backup.id && (selected.provider !== backup.provider || selected.provider === 'claude')
}

/** A profile nickname is local. The same provider login can appear under several nicknames. */
export function loginKey(p: Profile): string {
  return p.provider + '/' + (p.status?.email?.toLowerCase() ?? p.id)
}

/** Callers supply the original profile id when resuming. Only unpinned new work can change accounts. */
export function routeProfile(prefs: Preferences, requestedId?: string, now = Date.now()): Profile {
  const id = requestedId === undefined ? prefs.defaultId : requestedId
  const selected = prefs.profiles.find(profile => profile.id === id)
  if (!selected) throw new Error('That account is no longer available. Choose another account.')
  if (requestedId !== undefined || !prefs.fallbackId) return selected
  const backup = prefs.profiles.find(profile => profile.id === prefs.fallbackId)
  if (!backup || backup.backupPaused || !canBackUp(selected, backup)) return selected
  if (loginKey(selected) === loginKey(backup)) return selected
  if ([backup, selected].some(p => p.status?.state === 'signed-out' || p.status?.state === 'missing')) return selected
  const current = activeUsage(selected, now)
  const other = activeUsage(backup, now)
  if (!current || current.usedPercent < prefs.threshold) return selected
  if (!other && prefs.allowUnreportedBackup !== true) return selected
  // An idle backup still cannot take new work if it was already over budget this week.
  const last = backup.usage
  if (last && last.resetsAt * 1000 > now && last.usedPercent >= prefs.threshold) return selected
  if (selected.provider === backup.provider && current.usedPercent >= 100) return selected
  return backup
}
