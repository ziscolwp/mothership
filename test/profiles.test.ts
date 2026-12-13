import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { grokUsage, profileHome, Profiles } from '../src/main/profiles'
import { activeUsage, defaultPreferences, isProvider, providerName, PROVIDERS, routeProfile } from '../src/shared/profiles'
import type { Preferences, Profile, Usage } from '../src/shared/profiles'

const now = Date.now()
const sample = (usedPercent: number): Usage => ({ usedPercent, observedAt: now, resetsAt: Math.floor(now / 1000) + 3600 })
const prefs = (from?: Usage, to?: Usage): Preferences => ({
  ...defaultPreferences(), defaultId: 'claude', fallbackId: 'codex',
  profiles: defaultPreferences().profiles.map(p => ({ ...p, usage: p.id === 'claude' ? from : to }))
})

describe('routing a new session', () => {
  it('starts with the existing installation of each assistant and no automatic changes', () => {
    expect(PROVIDERS.map(providerName)).toEqual(['Claude', 'Codex', 'Grok'])
    expect(PROVIDERS.every(isProvider)).toBe(true)
    expect(isProvider('toString')).toBe(false)
    expect(isProvider(['claude'])).toBe(false)
    const initial = defaultPreferences()
    expect(initial).toMatchObject({ threshold: 95, fallbackId: null })
    expect(initial.profiles.map(p => p.id)).toEqual(PROVIDERS)
    expect(routeProfile(initial).id).toBe(initial.defaultId)
  })

  it('uses the explicitly configured backup at the threshold, never after an explicit choice', () => {
    const settings = prefs(sample(95), sample(20))
    expect(routeProfile(settings).id).toBe('codex')
    expect(routeProfile({ ...settings, threshold: 96 }).id).toBe('claude')
    expect(routeProfile(settings, 'claude').id).toBe('claude')
    expect(routeProfile(settings, 'grok').id).toBe('grok')
    expect(routeProfile({ ...settings, fallbackId: null }).id).toBe('claude')
    expect(() => routeProfile(settings, 'forgotten')).toThrow()
    expect(() => routeProfile({ ...settings, defaultId: 'unknown' })).toThrow()
    expect(routeProfile({ ...settings, fallbackId: 'unknown' }).id).toBe('claude')
    expect(routeProfile({ ...settings, fallbackId: 'claude' }).id).toBe('claude')
  })

  it('requires two current weekly readings and capacity on the other provider', () => {
    const full = sample(100)
    const clear = sample(0)
    const stale = { ...clear, observedAt: now - 31 * 60_000 }
    const reset = { ...full, resetsAt: Math.floor(now / 1000) }
    expect(routeProfile(prefs(full, clear), undefined, now).id).toBe('codex')
    for (const pair of [prefs(full, sample(95)), prefs(full), prefs(undefined, clear), prefs(full, stale), prefs(reset, clear)]) {
      expect(routeProfile(pair, undefined, now).id).toBe('claude')
    }
    const profile: Profile = { id: 'codex', provider: 'codex', builtin: true, label: 'Main' }
    for (const usage of [stale, reset, { ...clear, observedAt: now + 1 }, sample(NaN), sample(-1), sample(101), { ...clear, resetsAt: now }]) {
      expect(activeUsage({ ...profile, usage }, now)).toBeUndefined()
    }
  })
})

let home: string
let index: Profiles
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'mothership-profiles-'))
  index = new Profiles(home)
  await index.load()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  await rm(home, { recursive: true, force: true })
})

describe('local account list', () => {
  it('shows live identity without storing it, and replaces the old total when a login changes', async () => {
    const initial = Date.now()-3000
    const report = (email: string, usedPercent: number, checkedAt: number) => ({
      status: {state:'signed-in' as const,email,plan:'Max',checkedAt},usage:{...sample(usedPercent),observedAt:checkedAt}
    })
    await index.checked('claude',report('one@example.test',95,initial))
    expect(index.get().profiles[0]?.status?.email).toBe('one@example.test')
    await index.checked('claude',report('two@example.test',12,initial+500))
    await index.checked('claude',report('one@example.test',95,initial))
    await index.record('claude',{...sample(98),observedAt:initial+200})
    expect(index.get().profiles[0]).toMatchObject({status:{email:'two@example.test'},usage:{usedPercent:12}})
    const saved = await readFile(join(home,'profiles.json'),'utf8')
    expect(saved).not.toContain('example.test')
    expect(saved).not.toContain('Max')
    await index.checked('claude',{status:{state:'signed-out',checkedAt:initial+1000}})
    expect(index.get().profiles[0]?.usage).toBeUndefined()
    await index.load()
    expect(index.get().profiles[0]?.status).toBeUndefined()
  })

  it('keeps a valid snapshot on check failure, skips removed accounts and rejects pre-login checks', async () => {
    const added = await index.add('codex','Edit')
    const status = {state:'signed-in' as const,checkedAt:now,email:'edit@example.test'}
    await index.record('codex',sample(32))
    await index.checked('codex',{status:{state:'unknown',checkedAt:now}})
    expect(index.get().profiles[1]?.usage?.usedPercent).toBe(32)
    await index.clearUsage('codex',true)
    await index.remove(added.id)
    for (const id of ['codex',added.id]) await index.checked(id,{status,usage:sample(65)})
    expect(index.get().profiles[1]?.status).toBeUndefined()
    expect(index.get().profiles[1]?.usage).toBeUndefined()
    expect(index.get().profiles).toHaveLength(3)
  })

  it('does not send new work to an explicitly signed-out or missing backup even with the idle option', () => {
    const settings={...prefs(sample(96)),allowUnreportedBackup:true}
    for (const state of ['signed-out','missing'] as const) {
      const profiles=settings.profiles.map(p=>p.id==='codex'?{...p,status:{state,checkedAt:now}}:p)
      expect(routeProfile({...settings,profiles}).id).toBe('claude')
    }
  })

  it('keeps the selected profile when both Claude profiles report the same login', () => {
    const main={...defaultPreferences().profiles[0]!,usage:sample(95),status:{state:'signed-in' as const,email:'one@example.test',checkedAt:now}}
    const second={...main,id:'studio',usage:sample(12),status:{...main.status,email:'ONE@example.test'}}
    expect(routeProfile({...defaultPreferences(),profiles:[main,second],fallbackId:'studio'}).id).toBe('claude')
  })

  it('accepts the verified current login on restart even if a previous login had a higher reading',async()=>{
    const previous={...sample(95),observedAt:now-1000}
    await index.record('codex',previous)
    await index.load()
    await index.checked('codex',{status:{state:'signed-in',email:'current@example.test',checkedAt:now},usage:sample(12)})
    expect(index.get().profiles[1]?.usage?.usedPercent).toBe(12)
  })

  it('creates a fresh home for every sign-in and keeps only the public fields after a restart', async () => {
    const work = await index.add('claude', '  Work  ')
    const other = await index.add('codex', 'Work')
    expect(work).toMatchObject({ label: 'Work', provider: 'claude', builtin: false })
    expect(work.id).not.toBe(other.id)
    const dir = profileHome(home, 'claude', work.id)
    expect(dir.startsWith(home + '/')).toBe(true)
    expect(dir).not.toContain('Work')
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
    const settings = { defaultId: work.id, threshold: 87, fallbackId: other.id, ignored: 'discard me' }
    await index.configure(settings)
    const usage = { ...sample(93), ignored: 'discard me' }
    await index.record(work.id, usage)
    expect((await readFile(join(home, 'profiles.json'), 'utf8'))).not.toContain('discard me')
    const restored = new Profiles(home)
    await restored.load()
    expect(restored.get()).toEqual(index.get())
    expect(restored.get().profiles.find(p => p.id === work.id)?.usage).toEqual(sample(93))
    expect(restored.get()).toMatchObject({ defaultId: work.id, threshold: 87, fallbackId: other.id })
  })

  it('forgets the account without deleting its data and clears broken selections', async () => {
    const work = await index.add('codex', 'Studio')
    const dir = profileHome(home, 'codex', work.id)
    await writeFile(join(dir, 'notes'), 'keep')
    await index.configure({ defaultId: 'grok', fallbackId: work.id, threshold: 85 })
    await index.remove(work.id)
    expect(index.get()).toMatchObject({ defaultId: 'grok', fallbackId: null, threshold: 85 })
    expect(await readFile(join(dir, 'notes'), 'utf8')).toBe('keep')
    const other = await index.add('claude', 'Other')
    await index.configure({ defaultId: other.id, fallbackId: 'codex', threshold: 90 })
    await index.remove(other.id)
    expect(index.get()).toMatchObject({ defaultId: 'claude', fallbackId: null })
    await expect(index.remove('codex')).rejects.toThrow()
    await expect(index.remove('missing')).rejects.toThrow()
  })

  it('rejects bad labels, unknown providers and invalid routing settings', async () => {
    for (const label of ['', '    ', 'Line\nbreak', 'x'.repeat(100), 12 as unknown as string]) {
      await expect(index.add('claude', label)).rejects.toThrow()
    }
    await expect(index.add('unknown' as 'claude', 'Label')).rejects.toThrow()
    await index.add('claude', 'Studio')
    const work = await index.add('codex', 'Work')
    const stream = await index.add('grok', 'Work')
    await expect(index.add('claude', ' STUDIO ')).rejects.toThrow()
    const initial = index.get()
    const valid = { defaultId: 'claude', fallbackId: null, threshold: 91 }
    for (const invalid of [
      { defaultId: 'gone' }, { fallbackId: 'gone' }, { fallbackId: 'claude' },
      { defaultId: 'codex', fallbackId: work.id }, { defaultId: 'grok', fallbackId: stream.id },
      { threshold: NaN }, { threshold: 101 }, { threshold: 1.1 }, { threshold: 0 }
    ]) await expect(index.configure({ ...valid, ...invalid })).rejects.toThrow()
    expect(index.get()).toEqual(initial)
  })

  it('can explicitly use an idle backup, but never a backup last seen over threshold this week', async () => {
    const extra = await index.add('claude','Backup')
    const options = { defaultId:'claude', fallbackId:extra.id, threshold:95, allowUnreportedBackup:true }
    await index.configure(options)
    await index.load()
    expect(routeProfile(index.get()).id).toBe('claude')
    await index.record('claude', sample(95))
    expect(routeProfile(index.get()).id).toBe(extra.id)
    expect(routeProfile(index.get(),'claude').id).toBe('claude')
    await index.record(extra.id, sample(96))
    expect(routeProfile(index.get()).id).toBe('claude')
    vi.useFakeTimers({toFake:['Date']})
    vi.setSystemTime(now+31*60_000)
    await index.load()
    await index.record('claude',{...sample(97),observedAt:Date.now()})
    expect(routeProfile(index.get()).id).toBe('claude')
    await index.remove(extra.id)
    expect(index.get().allowUnreportedBackup).toBeFalsy()
  })

  it('can budget new Claude work across two chosen subscriptions before either hits its limit', async () => {
    const second = await index.add('claude', 'Edit')
    await index.configure({ defaultId: 'claude', fallbackId: second.id, threshold: 95 })
    await index.record('claude', sample(95))
    expect(routeProfile(index.get()).id).toBe('claude')
    await index.record(second.id, sample(50))
    await index.load()
    expect(routeProfile(index.get()).id).toBe(second.id)
    expect(routeProfile(index.get(), 'claude').id).toBe('claude')
    await index.record('claude', sample(100))
    expect(routeProfile(index.get()).id).toBe('claude')
    const other = await index.add('grok', 'Billing')
    await index.record('grok', sample(99))
    await index.record(other.id, sample(1))
    expect(routeProfile({ ...index.get(), defaultId: 'grok', fallbackId: other.id }).id).toBe('grok')
  })

  it('keeps a newer weekly total when an idle tab reports a lower value for the same reset', async () => {
    await index.record('claude', { ...sample(95), observedAt:now-500 })
    await index.record('claude', sample(40))
    expect(index.get().profiles.find(p=>p.id==='claude')?.usage?.usedPercent).toBe(95)
  })

  it('clears readings on sign-in and rejects a replay even after a restart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    await index.record('codex', sample(96))
    await index.clearUsage('codex')
    expect(index.get().profiles.find(p => p.id === 'codex')?.usage).toBeUndefined()
    await index.clearUsage('missing')
    const restored = new Profiles(home)
    await restored.load()
    await restored.record('codex', sample(96))
    expect(restored.get().profiles.find(p => p.id === 'codex')?.usage).toBeUndefined()
    vi.setSystemTime(now + 1000)
    await restored.record('codex', { ...sample(4), observedAt: now + 1000 })
    expect(restored.get().profiles.find(p => p.id === 'codex')?.usage?.usedPercent).toBe(4)
  })

  it('keeps overlapping updates in order and ignores late or invalid weekly samples', async () => {
    const [a, b] = await Promise.all([index.add('grok', 'Edit'), index.add('claude', 'Base')])
    await Promise.all([
      index.record(a.id, sample(2)), index.record(b.id, sample(6)),
      index.record(a.id, { ...sample(1), observedAt: now - 1000 }),
      index.record(a.id, sample(211)), index.record('forgotten', sample(1))
    ])
    const check = new Profiles(home)
    await check.load()
    expect(check.get().profiles.find(p => p.id === a.id)?.usage).toEqual(sample(2))
    expect(check.get().profiles.find(p => p.id === b.id)?.usage).toEqual(sample(6))
  })

  it('does not keep replacing the settings file when a host repeats the same snapshot', async () => {
    await index.record('claude', sample(19))
    const file = join(home, 'profiles.json')
    const first = await stat(file)
    expect(first.mode & 0o777).toBe(0o600)
    await index.record('claude', sample(19))
    expect((await stat(file)).ino).toBe(first.ino)
  })

  it('keeps valid rows from a damaged list and ignores paths, foreign fields and invented built-ins', async () => {
    const work = await index.add('grok', 'Other')
    const file = join(home, 'profiles.json')
    await writeFile(file, JSON.stringify({
      profiles: [null, { id: 'codex', provider: 'claude', label: 'Other', usage: sample(30) },
        { ...work, id: '../escape' }, { ...work, provider: 'unknown' }, { ...work, label: ' ' },
        { ...work, usage: sample(-2), ignored: 'drop', builtin: true }, { ...work, label: 'Duplicate' }],
      defaultId: 'missing', threshold: -1, fallbackId: work.id
    }))
    await index.load()
    expect(index.get()).toEqual({ ...defaultPreferences(), profiles: [...defaultPreferences().profiles, work] })
    await writeFile(file, 'broken')
    await index.load()
    expect(index.get()).toEqual(defaultPreferences())
  })

  it('publishes only successful writes and still accepts the next update after a failure', async () => {
    const file = join(home, 'profiles.json')
    await mkdir(file)
    await expect(index.configure({ defaultId: 'grok', threshold: 33, fallbackId: null })).rejects.toThrow()
    expect(index.get()).toEqual(defaultPreferences())
    await rm(file, { recursive: true })
    await index.configure({ defaultId: 'grok', threshold: 33, fallbackId: null })
    expect(index.get().defaultId).toBe('grok')
  })
})

describe('profile locations', () => {
  it('uses existing home overrides for built-ins and rejects untrusted profile ids', () => {
    for (const provider of PROVIDERS) {
      const config = provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : provider.toUpperCase() + '_HOME'
      const override = 'CLIENT_SESSIONS_' + provider.toUpperCase() + '_DIR'
      vi.stubEnv(override, undefined)
      vi.stubEnv(config, undefined)
      expect(profileHome(home, provider, provider)).toBe(join(homedir(), '.' + provider))
      vi.stubEnv(config, join(home, 'personal'))
      expect(profileHome(home, provider, provider)).toBe(join(home, 'personal'))
      vi.stubEnv(override, join(home, 'test'))
      expect(profileHome(home, provider, provider)).toBe(join(home, 'test'))
    }
    for (const id of ['codex', '../x', '/x', '', 'x/../claude', randomUUID() + '/dir']) {
      expect(() => profileHome(home, 'claude', id)).toThrow()
    }
    expect(() => profileHome(home, 'bad' as 'claude', 'bad')).toThrow()
    const root = '/Users/a-media-editor/Library/Application Support/Mothership'
    expect(Buffer.byteLength(join(profileHome(root, 'grok', randomUUID()), 'leader.sock.daemon'))).toBeLessThan(104)
  })
})

describe('Grok usage from the installed CLI', () => {
  const run = async (response: string, exit = 0) => {
    const command = join(home, 'fake grok')
    await writeFile(command, `#!/bin/sh
[ "$GROK_HOME" = "${home}" ] && [ "$1" = usage ] && [ "$2" = --json ] || exit 1
if read -r anything; then exit 1; fi
printf '%s' '${response}'
exit ${exit}
`, { mode: 0o700 })
    return grokUsage(command, home)
  }
  it('returns only a complete weekly limit with a future reset', async () => {
    const ok = { status: 'ok', partialFailure: null, period: 'weekly', usedPercent: 24.5, resetsAt: new Date(sample(1).resetsAt * 1000).toISOString() }
    expect(await run(JSON.stringify(ok))).toEqual({ ...sample(24.5), observedAt: expect.any(Number) })
    for (const invalid of [{ status: 'offline' }, { partialFailure: true }, { period: 'monthly' }, { usedPercent: -1 }, { resetsAt: 'bad' }, { usedPercent: '50' }]) {
      expect(await run(JSON.stringify({ ...ok, ...invalid }))).toBeUndefined()
    }
    expect(await run('not JSON')).toBeUndefined()
    expect(await run(JSON.stringify(ok), 1)).toBeUndefined()
    expect(await grokUsage(join(home, 'missing'), home)).toBeUndefined()
    expect(await grokUsage('', home)).toBeUndefined()
  })

  it('does not restore a Grok reading that started before the user changed logins', async () => {
    const command = join(home, 'grok stub')
    const ok = { status: 'ok', partialFailure: null, period: 'weekly', usedPercent: 21, resetsAt: sample(21).resetsAt }
    await writeFile(command, `#!/bin/sh\nprintf '%s' '${JSON.stringify(ok)}'\n`, { mode: 0o700 })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    const pending = grokUsage(command, home)
    vi.setSystemTime(now + 1000)
    const clear = index.clearUsage('grok')
    vi.setSystemTime(now + 2000)
    await clear
    const reading = await pending
    expect(reading?.observedAt).toBe(now)
    await index.record('grok', reading!)
    expect(index.get().profiles.find(p => p.id === 'grok')?.usage).toBeUndefined()
  })
})
