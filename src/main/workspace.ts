import { isAbsolute, join } from 'node:path'
import { lstat } from 'node:fs/promises'
import { conversationKey, placeOf, tidyName } from '../shared/names'
import { routeProfile } from '../shared/profiles'
import type { Profile } from '../shared/profiles'
import type { HistoryEntry, LiveSession } from '../shared/types'
import type { NewSession } from '../shared/api'
import type { StartRequest } from '../host/protocol'
import { listCodex } from './codex'
import { listGrok } from './grok'
import { profileHome, Profiles } from './profiles'
import { assistantProgram } from './providerLaunch'
import { History, conversationFiles, isSessionId, mapLimit } from './transcripts'
import type { Store } from './store'

export class Workspace {
  private readonly claude = new Map<string, History>()
  private readonly observed = new Map<string, number>()

  constructor(private readonly home: string, readonly profiles: Profiles, private readonly store: Store) {}

  request(input: unknown): StartRequest {
    const r = input as Partial<NewSession> | null
    if (typeof r?.cwd !== 'string' || !isAbsolute(r.cwd) || r.cwd.includes('\0') ||
        (r.resume !== undefined && typeof r.resume !== 'string') ||
        (r.name != null && typeof r.name !== 'string') ||
        (r.replaces !== undefined && typeof r.replaces !== 'string') ||
        (r.profileId !== undefined && typeof r.profileId !== 'string')) throw new Error('Invalid session request.')
    const account = routeProfile(this.profiles.get(), r.profileId ?? (r.resume !== undefined ? 'claude' : undefined))
    return {
      cwd: r.cwd, resume: r.resume, replaces: r.replaces, name: r.name ? tidyName(r.name) : null,
      profileId: account.id, provider: account.provider
    }
  }

  // Usage is part of the host snapshot so an app relaunch also sees work done while it was closed.
  async observe(list: readonly LiveSession[]): Promise<boolean> {
    let changed = false
    const recent = [...list].sort((a,b) => (b.usageAt ?? 0) - (a.usageAt ?? 0))
    for (const {profileId, usage, usageAt} of recent) {
      if (!profileId || !usageAt || usage === undefined || usageAt <= (this.observed.get(profileId) ?? 0)) continue
      this.observed.set(profileId, usageAt)
      try {
        if (usage) await this.profiles.record(profileId, usage)
        else if ((this.profiles.get().profiles.find(p => p.id === profileId)?.usage?.observedAt ?? 0) <= usageAt) await this.profiles.clearUsage(profileId, true)
        changed = true
      } catch {
        this.observed.delete(profileId)
      }
    }
    return changed
  }

  private async entries(p: Profile): Promise<Omit<HistoryEntry,'name'>[]> {
    const home = profileHome(this.home, p.provider, p.id)
    if (p.provider === 'grok') return listGrok(home)
    if (p.provider === 'codex') {
      // Don't create a provider directory or start a service just to check an unused account.
      if (!await lstat(join(home, 'sessions')).then(s => s.isDirectory(), () => false)
        && !await lstat(join(home, 'state_5.sqlite')).then(s => s.isFile(), () => false)) return []
      return listCodex({home,command:assistantProgram('codex')})
    }
    const history = this.claude.get(home) ?? new History(join(home, 'projects'))
    this.claude.set(home, history)
    return history.list()
  }

  async history(): Promise<HistoryEntry[]> {
    const roots = this.store.getRoots()
    if (!roots.length) return []
    await this.store.reloadNames()
    const rows = await mapLimit(this.profiles.get().profiles, 2, async p => {
      const items = await this.entries(p).catch(() => [])
      return items.filter(e => placeOf(e.cwd, roots).root !== null).map(e => ({
        ...e, provider: p.provider, profileId: p.id, profileLabel:p.builtin ? undefined : p.label, name: this.store.nameOf(conversationKey({...e,profileId:p.id}))
      }))
    })
    return rows.flat().sort((a,b) => b.lastAt - a.lastAt)
  }

  async files(id: unknown, profileId: unknown): Promise<string[]> {
    if (typeof id !== 'string' || !isSessionId(id) || typeof profileId !== 'string') throw new Error('Invalid conversation.')
    const account = routeProfile(this.profiles.get(), profileId)
    if (account.provider !== 'claude') throw new Error('Manage this conversation in its own assistant.')
    return conversationFiles(join(profileHome(this.home,'claude',account.id), 'projects'), id)
  }
}
