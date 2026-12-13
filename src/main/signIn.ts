// Sign-in stays in the app process. No session host, shell, file-backed terminal or replay.
import { app, BrowserWindow, ipcMain } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron'
import { accessSync, constants } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node-pty'
import type { IPty } from 'node-pty'
import { CH } from '../shared/api'
import { providerName } from '../shared/profiles'
import type { Result } from '../shared/types'
import { assistantEnv, assistantProgram, loginArgs } from './providerLaunch'
import { profileHome } from './profiles'
import type { Profiles } from './profiles'

interface Attempt {
  readonly id: string
  readonly ticket: string
  readonly sender: WebContents
  readonly cancel: () => void
  pty?: IPty
}

export interface SignInHandlers {
  readonly active: (id: string) => boolean
  readonly close: () => void
}

export function trusted({ sender, senderFrame }: IpcMainEvent | IpcMainInvokeEvent): boolean {
  if (!senderFrame || sender.isDestroyed() || senderFrame !== sender.mainFrame) return false
  if (BrowserWindow.fromWebContents(sender)?.webContents !== sender) return false
  const dev = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
  const expected = dev ? new URL(dev).href : pathToFileURL(join(app.getAppPath(), 'out/renderer/index.html')).href
  return senderFrame.url === expected
}

const reject = (error: string): Result<null> => ({ ok: false, error })
const dimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 500

export function signInHandlers(home: string, profiles: Profiles, busy: (id: string) => boolean, changed: () => void): SignInHandlers {
  let current: Attempt | null = null

  function finish(attempt: Attempt, success?: boolean): void {
    if (current !== attempt) return
    current = null
    const { sender, cancel, pty } = attempt
    sender.off('destroyed', cancel)
    sender.off('did-start-navigation', cancel)
    sender.off('render-process-gone', cancel)
    if (success === undefined) {
      try { pty?.kill('SIGKILL') } catch { /* already exited */ }
    } else if (!sender.isDestroyed()) {
      sender.send(CH.signInExit, attempt.ticket, success)
      changed()
    }
  }

  ipcMain.handle(CH.startSignIn, async (event, id: unknown, ticket: unknown, cols: unknown, rows: unknown): Promise<Result<null>> => {
    if (!trusted(event) || typeof ticket !== 'string' || !/^[a-f0-9-]{36}$/.test(ticket) || !dimension(cols) || !dimension(rows)) {
      return reject('Close this panel and start sign-in again.')
    }
    const profile = profiles.get().profiles.find(p => p.id === id)
    if (!profile) return reject('Choose an available account.')
    if (current) return reject('Finish the other sign-in first.')
    const inUse = 'Close the sessions using this account before signing in again.'
    if (busy(profile.id)) return reject(inUse)
    const { provider } = profile
    const program = assistantProgram(provider)
    try {
      if (!isAbsolute(program)) throw new Error()
      accessSync(program, constants.X_OK)
    } catch {
      return reject(`Install ${providerName(provider)} on this Mac, then try again.`)
    }

    // Reserve the account before the first await. A reload or a cancelled dialog invalidates this
    // exact attempt, even if a new attempt for the same profile has already started.
    const sender = event.sender
    const attempt: Attempt = { id: profile.id, ticket, sender, cancel: () => finish(attempt) }
    current = attempt
    sender.once('destroyed', attempt.cancel)
    sender.once('did-start-navigation', attempt.cancel)
    sender.once('render-process-gone', attempt.cancel)
    try {
      const dir = profileHome(home, provider, profile.id)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      if (current !== attempt) return reject('Sign-in cancelled.')
      await profiles.clearUsage(profile.id, true)
      changed()
      if (current !== attempt) return reject('Sign-in cancelled.')
      if (!trusted(event) || busy(profile.id) || !profiles.get().profiles.some(p => p.id === profile.id)) {
        finish(attempt)
        return reject(inUse)
      }
      // Invoke the provider directly, with its own login args and no inherited API key overrides.
      const pty = spawn(program, loginArgs(provider), {
        name: 'xterm-256color', cols, rows, cwd: home, env: assistantEnv(provider, dir, true)
      })
      attempt.pty = pty
      pty.onData(data => {
        if (current !== attempt) return
        if (!trusted(event)) return finish(attempt)
        sender.send(CH.signInData, ticket, data)
      })
      pty.onExit(({ exitCode, signal }) => {
        if (current !== attempt) return
        if (exitCode !== 0 || signal) return finish(attempt, false)
        void profiles.clearUsage(profile.id).then(() => finish(attempt, true), () => finish(attempt, false))
      })
      return { ok: true, value: null }
    } catch {
      finish(attempt)
      return reject(`Could not open ${providerName(provider)} sign-in. Check the app is installed and try again.`)
    }
  })

  function owned(event: IpcMainEvent, ticket: unknown): Attempt | undefined {
    if (current && current.sender === event.sender && current.ticket === ticket && trusted(event)) return current
    return undefined
  }

  function input(event: IpcMainEvent, ticket: unknown, data: unknown): void {
    const attempt = owned(event, ticket)
    if (!attempt || typeof data !== 'string' || data.length > 65_536) return
    try { attempt.pty?.write(data) } catch { finish(attempt) }
  }

  function resize(event: IpcMainEvent, ticket: unknown, cols: unknown, rows: unknown): void {
    const attempt = owned(event, ticket)
    if (!attempt || !dimension(cols) || !dimension(rows)) return
    try { attempt.pty?.resize(cols, rows) } catch { finish(attempt) }
  }

  function cancel(event: IpcMainEvent, ticket: unknown): void {
    owned(event, ticket)?.cancel()
  }

  ipcMain.on(CH.inputSignIn, input)
  ipcMain.on(CH.resizeSignIn, resize)
  ipcMain.on(CH.cancelSignIn, cancel)
  return {
    active: id => current?.id === id,
    close: () => {
      current?.cancel()
      ipcMain.removeHandler(CH.startSignIn)
      ipcMain.off(CH.inputSignIn, input)
      ipcMain.off(CH.resizeSignIn, resize)
      ipcMain.off(CH.cancelSignIn, cancel)
    }
  }
}
