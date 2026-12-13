// Use real local PTYs and synthetic CLIs. The Electron bridge is the outer test boundary.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Profiles, profileHome } from '../src/main/profiles'
import { accountHandlers } from '../src/main/accountHandlers'
import { Store } from '../src/main/store'
import { Workspace } from '../src/main/workspace'
import { signInHandlers } from '../src/main/signIn'
import { CH } from '../src/shared/api'
import { PROVIDERS } from '../src/shared/profiles'
import type { LiveSession, Result } from '../src/shared/types'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  const emitter = new EventEmitter()
  return {
    app: { getAppPath: () => '/app', isPackaged: true },
    BrowserWindow: { fromWebContents: (sender: WindowStub) => sender.belongsToApp ? { webContents: sender } : null },
    ipcMain: Object.assign(emitter, { handle: emitter.on, removeHandler: emitter.removeAllListeners })
  }
})

class WindowStub extends EventEmitter {
  readonly mainFrame = { url: 'file:///app/out/renderer/index.html' }
  belongsToApp = true
  isDestroyed(): boolean { return false }
  send(channel: string, ...args: unknown[]): void { this.emit(channel, ...args) }
  event() { return { sender: this, senderFrame: this.mainFrame } }
}

let sender: WindowStub
let home: string
let program: string
let profiles: Profiles
let busy: string | null
let signIns: ReturnType<typeof signInHandlers>
let notifications: number
let attempt: string
let seen: string
let exited: boolean | null

async function start(id: string, request = attempt, win = sender, event = win.event()): Promise<Result<null>> {
  const run = ipcMain.listeners(CH.startSignIn)[0]!
  return run(event, id, request, 80, 18)
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'login-fixture-'))
  profiles = new Profiles(home)
  await profiles.load()
  sender = new WindowStub()
  program = join(home, 'CLI with spaces')
  for (const provider of PROVIDERS) {
    vi.stubEnv('CLIENT_SESSIONS_' + provider.toUpperCase(), program)
    vi.stubEnv('CLIENT_SESSIONS_' + provider.toUpperCase() + '_DIR', join(home, provider))
  }
  vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', '1')
  await writeFile(program, `#!/bin/sh
printf 'launch %s in %s\\n' "$*" "$CLIENT_SESSIONS_ACCOUNT"
if [ -n "$CLAUDE_CODE_USE_BEDROCK" ]; then exit 2; fi
read -r choice
stty size
[ "$choice" = done ] || exit 1
`, { mode: 0o700 })
  busy = null
  seen = ''
  exited = null
  notifications = 0
  attempt = randomUUID()
  sender.on(CH.signInData, (ticket, data) => { if (ticket === attempt) seen += data })
  sender.on(CH.signInExit, (ticket, ok) => { if (ticket === attempt) exited = ok })
  signIns = signInHandlers(home, profiles, id => busy === id, () => { notifications++ })
})

afterEach(async () => {
  signIns?.close()
  vi.unstubAllEnvs()
  await rm(home, { recursive: true, force: true })
})

async function until(check: () => boolean): Promise<void> {
  const limit = Date.now() + 3000
  while (!check()) {
    if (Date.now() > limit) throw new Error('Timed out waiting for the sign-in fixture')
    await new Promise(resolve => setTimeout(resolve, 15))
  }
}

describe('private native sign-in', () => {
  it('makes the provider, account, private terminal and cancel action visible before starting', async () => {
    const profile = { id: 'codex', label: 'Studio', provider: 'codex' as const, builtin: true }
    // The node test project excludes JSX, so use Vitest's renderer transform for the actual component.
    const { SignIn } = await vi.importActual<{ SignIn: React.ComponentType<{ profile: typeof profile; onDone: () => void }> }>('../src/renderer/SignIn')
    const dialog = renderToStaticMarkup(createElement(SignIn, { profile, onDone: () => undefined }))
    expect(dialog).toContain('Sign in to Codex')
    expect(dialog).toContain('Studio')
    expect(dialog).toContain('Cancel')
    expect(dialog).toContain('aria-label="Codex sign-in"')
  })

  it.each(PROVIDERS)('runs the fixed %s sign-in in its own profile and never records the conversation', async provider => {
    const profile = await profiles.add(provider, 'Studio')
    await profiles.record(profile.id, { usedPercent: 95, observedAt: Date.now(), resetsAt: Math.floor(Date.now() / 1000) + 100 })
    expect(await start(profile.id)).toEqual({ ok: true, value: null })
    expect(signIns.active(profile.id)).toBe(true)
    expect(profiles.get().profiles.find(p => p.id === profile.id)?.usage).toBeUndefined()
    expect(profiles.get().profiles.find(p => p.id === profile.id)?.backupPaused).toBe(true)
    await until(() => seen.includes('launch'))
    const args = { claude: 'auth login --claudeai', codex: 'login', grok: 'login --oauth' }
    expect(seen).toContain('launch ' + args[provider] + ' in ' + profileHome(home, provider, profile.id))
    ipcMain.emit(CH.resizeSignIn, sender.event(), attempt, 65, 20)
    ipcMain.emit(CH.inputSignIn, sender.event(), attempt, 'done\r')
    await until(() => exited !== null)
    expect(exited).toBe(true)
    expect(profiles.get().profiles.find(p => p.id === profile.id)?.backupPaused).toBeFalsy()
    expect(signIns.active(profile.id)).toBe(false)
    expect(notifications).toBeGreaterThan(0)
    expect(seen).toContain('20 65')
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(await readFile(join(home, 'profiles.json'), 'utf8')).not.toContain('launch')
  })

  it('fails closed for outside senders, embedded frames, arbitrary account ids and tabs using the account', async () => {
    const external = new WindowStub()
    external.mainFrame.url = 'https://example.invalid/'
    expect((await start('codex', attempt, external)).ok).toBe(false)
    external.mainFrame.url = sender.mainFrame.url
    external.belongsToApp = false
    expect((await start('codex', attempt, external)).ok).toBe(false)
    expect((await start('codex', attempt, sender, { sender, senderFrame: { ...sender.mainFrame } })).ok).toBe(false)
    expect((await start('codex', 'invalid')).ok).toBe(false)
    expect((await start('../../elsewhere')).ok).toBe(false)
    busy = 'codex'
    expect((await start('codex')).ok).toBe(false)
    expect(signIns.active('codex')).toBe(false)
    expect(notifications).toBe(0)
  })

  it('rejects duplicate starts and ignores input or cancellation from another frame or attempt', async () => {
    const { id } = await profiles.add('claude', 'Work')
    const moving = start(id)
    expect((await start('grok', randomUUID())).ok).toBe(false)
    expect((await moving).ok).toBe(true)
    await until(() => seen.includes('launch'))
    ipcMain.emit(CH.cancelSignIn, new WindowStub().event(), attempt)
    ipcMain.emit(CH.cancelSignIn, sender.event(), randomUUID())
    expect(signIns.active(id)).toBe(true)
    ipcMain.emit(CH.inputSignIn, sender.event(), randomUUID(), 'wrong\r')
    ipcMain.emit(CH.inputSignIn, new WindowStub().event(), attempt, 'wrong\r')
    ipcMain.emit(CH.inputSignIn, sender.event(), attempt, 'x'.repeat(100_000) + '\r')
    ipcMain.emit(CH.inputSignIn, sender.event(), attempt, { text: 'wrong' })
    ipcMain.emit(CH.resizeSignIn, sender.event(), attempt, -1, 2000)
    ipcMain.emit(CH.inputSignIn, sender.event(), attempt, 'done\r')
    await until(() => exited !== null)
    expect(seen).toContain('18 80')
    expect(exited).toBe(true)
  })

  it('releases a reservation cancelled before the native process starts', async () => {
    const pending = start('claude')
    ipcMain.emit(CH.cancelSignIn, sender.event(), attempt)
    expect(signIns.active('claude')).toBe(false)
    expect((await pending).ok).toBe(false)
    expect(seen).toBe('')
  })

  it.each(['destroyed', 'did-start-navigation', 'render-process-gone', 'cancel', 'shutdown'])('disposes the private terminal on %s', async event => {
    const { id } = await profiles.add('codex', 'Work')
    expect((await start(id)).ok).toBe(true)
    await until(() => seen.includes('launch'))
    if (event === 'shutdown') signIns.close()
    else if (event === 'cancel') ipcMain.emit(CH.cancelSignIn, sender.event(), attempt)
    else sender.emit(event)
    expect(signIns.active(id)).toBe(false)
    expect(exited).toBeNull()
    expect(sender.listenerCount('did-start-navigation')).toBe(0)
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(sender.listenerCount('render-process-gone')).toBe(0)
  })

  it('reports a failed native login without an automatic retry, then allows another attempt', async () => {
    const { id } = await profiles.add('grok', 'Work')
    expect((await start(id)).ok).toBe(true)
    ipcMain.emit(CH.inputSignIn, sender.event(), attempt, 'decline\r')
    await until(() => exited !== null)
    expect(exited).toBe(false)
    expect(signIns.active(id)).toBe(false)
    expect((await start(id, randomUUID())).ok).toBe(true)
  })

  it('persists choices and protects an account in use through the window bridge', async()=>{
    signIns.close()
    const store = new Store(home)
    await store.load()
    const open: LiveSession[] = []
    const bridge = accountHandlers(home, new Workspace(home, profiles, store), () => open, () => notifications++)
    signIns = bridge.login
    const invoke = (channel: string, ...args: unknown[]) => ipcMain.listeners(channel)[0]!(sender.event(), ...args)
    expect(invoke(CH.accounts).defaultId).toBe('claude')
    const outsider = new WindowStub()
    outsider.belongsToApp = false
    expect(ipcMain.listeners(CH.accounts)[0]!(outsider.event())).toBeUndefined()
    expect((await ipcMain.listeners(CH.refreshAccounts)[0]!(outsider.event())).ok).toBe(false)
    const added = await invoke(CH.addAccount,'claude','Production')
    expect(added.ok).toBe(true)
    const profileId = added.value.id
    await writeFile(program,`#!/bin/sh
case "$*" in
  "auth status --json")
    if [ "$CLAUDE_CONFIG_DIR" = "${profileHome(home,'claude',profileId)}" ]; then
      echo '{"loggedIn":true,"email":"new@example.test"}'
    else
      echo '{"loggedIn":false}'; exit 1
    fi ;;
  *) exit 1 ;;
esac
`,{mode:0o700})
    expect((await invoke(CH.refreshAccounts)).ok).toBe(true)
    expect(invoke(CH.accounts).profiles.at(-1).status.email).toBe('new@example.test')
    expect(invoke(CH.accounts).profiles[0].status.state).toBe('signed-out')
    expect((await invoke(CH.refreshAccounts,'../../escape')).ok).toBe(false)
    const checked = invoke(CH.accounts).profiles.at(-1).status.checkedAt
    await invoke(CH.refreshAccounts)
    expect(invoke(CH.accounts).profiles.at(-1).status.checkedAt).toBe(checked)
    await Promise.all([invoke(CH.refreshAccounts,true),invoke(CH.refreshAccounts,true)])
    expect(invoke(CH.accounts).profiles.at(-1).status.checkedAt).toBeGreaterThan(checked)
    for (const channel of [CH.addAccount,CH.configure,CH.removeAccount]) {
      expect((await ipcMain.listeners(channel)[0]!(outsider.event())).ok).toBe(false)
    }
    expect((await invoke(CH.configure,null)).ok).toBe(false)
    expect((await invoke(CH.configure,{defaultId:'codex',threshold:92,fallbackId:profileId})).ok).toBe(true)
    expect(invoke(CH.accounts)).toMatchObject({defaultId:'codex',threshold:92,fallbackId:profileId})
    const usage = {usedPercent:27,resetsAt:Math.floor(Date.now()/1000)+1000,observedAt:Date.now()}
    open.push({profileId,state:'ready',usageAt:usage.observedAt,usage} as LiveSession)
    const before = notifications
    bridge.observe(open)
    await until(()=>notifications>before)
    expect(invoke(CH.accounts).profiles.at(-1).usage.usedPercent).toBe(27)
    expect((await invoke(CH.removeAccount,profileId)).ok).toBe(false)
    expect((await start(profileId)).ok).toBe(false)
    open.pop()
    expect((await invoke(CH.removeAccount,profileId)).ok).toBe(true)
    expect(invoke(CH.accounts).fallbackId).toBeNull()
  })

  it('returns a plain failure when an assistant is missing', async () => {
    vi.stubEnv('CLIENT_SESSIONS_CLAUDE', join(home, 'missing-cli'))
    const result = await start('claude')
    expect(result.ok).toBe(false)
    expect(signIns.active('claude')).toBe(false)
    expect(JSON.stringify(result)).not.toContain(home)
  })
})
