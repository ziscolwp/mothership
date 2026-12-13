import { ipcMain } from 'electron'
import { CH } from '../shared/api'
import type { AccountOptions } from '../shared/api'
import type { Profile, Preferences, Provider } from '../shared/profiles'
import type { LiveSession, Result } from '../shared/types'
import type { Workspace } from './workspace'
import { signInHandlers, trusted } from './signIn'
import { inspectAccount } from './accountStatus'
import { profileHome } from './profiles'
import { assistantProgram } from './providerLaunch'
import { mapLimit } from './transcripts'

export function accountHandlers(home: string, work: Workspace, sessions: () => readonly LiveSession[], changed: (prefs: Preferences) => void) {
  const profiles = work.profiles
  const publish = (): void => changed(profiles.get())
  const busy = (id: string): boolean => sessions().some(s => (s.profileId ?? 'claude') === id && s.state !== 'ended')
  const pending = new Map<string,Promise<void>>()
  const login = signInHandlers(home, profiles, busy, () => {
    for (const id of pending.keys()) if (login.active(id)) pending.delete(id)
    publish()
  })
  function refresh(p: Profile, force: boolean): Promise<void> | undefined {
    const { id, provider } = p
    if (login.active(id)) return
    const active = pending.get(id)
    if (active) return active
    const row = profiles.get().profiles.find(profile => profile.id === id)
    if (!row || (!force && row.status && Date.now() - row.status.checkedAt < 60_000)) return
    const request = inspectAccount(provider,assistantProgram(provider),profileHome(home,provider,id))
      .then(async report => {
        if (pending.get(id) !== request || login.active(id)) return
        await profiles.checked(id,report)
        publish()
      }).finally(() => {
        if (pending.get(id) === request) pending.delete(id)
      })
    pending.set(id, request)
    return request
  }
  async function update<T>(action: () => Promise<T>): Promise<Result<T>> {
    try {
      const value = await action()
      publish()
      return { ok: true, value }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'Could not save this change.' }
    }
  }

  const denied = {ok:false,error:'Reopen Accounts and try again.'}
  ipcMain.handle(CH.accounts, event => trusted(event) ? profiles.get() : undefined)
  ipcMain.handle(CH.refreshAccounts, async (event, force: unknown = false): Promise<Result<null>> => {
    if (!trusted(event) || typeof force !== 'boolean') return {ok:false,error:denied.error}
    try {
      await mapLimit(profiles.get().profiles, 3, async p => refresh(p,force))
      return {ok:true,value:null}
    } catch {
      return {ok:false,error:'Could not update all accounts. Try refreshing again.'}
    }
  })
  ipcMain.handle(CH.addAccount, (e, provider: Provider, label: string) => !trusted(e) ? denied : update<Profile>(() => profiles.add(provider, label)))
  ipcMain.handle(CH.removeAccount, (e, id: string) => !trusted(e) ? denied : update(async () => {
    if (busy(id) || login.active(id)) throw new Error('Close the sessions using this account first.')
    await profiles.remove(id)
    pending.delete(id)
    return null
  }))
  ipcMain.handle(CH.configure, (e, settings: AccountOptions) => !trusted(e) ? denied : update(async () => {
    if (!settings || typeof settings !== 'object') throw new Error('Choose an account.')
    await profiles.configure(settings)
    return profiles.get()
  }))
  return {
    login, observe(list: LiveSession[]) {
      void work.observe(list).then(updated => { if (updated) publish() })
    }
  }
}
