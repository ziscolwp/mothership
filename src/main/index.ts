import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, shell } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import { CH } from '../shared/api'
import { Workspace } from './workspace'
import { Profiles } from './profiles'
import { installMenu } from './menu'
import { accountHandlers } from './accountHandlers'
import { conversationKey, noticeOf, sessionName, tidyName } from '../shared/names'
import { wantsYou } from '../shared/order'
import { projectLabel } from '../shared/projects'
import type { LiveSession, Project, Result } from '../shared/types'
import { openInBrowser } from './browser'
import { isFolder } from './folders'
import { createClient, createVideo } from './create'
import type { NewClient } from './create'
import { hostBuild, Hosts } from './hosts'
import { appHome } from './paths'
import { pictureHandlers } from './pictures'
import { chatHandlers } from './chatHandlers'
import { oneAtATime } from '../shared/serial'
import { findProjects } from './projects'
import { restartSessions } from './restart'
import { Seen } from './seen'
import { Store } from './store'

const home = appHome()
app.setPath('userData', join(home, 'electron'))

let window: BrowserWindow | null = null
let selected: string | null = null
/** Pinned: the window floats above every other app's windows. */
let onTop = false
/** Called when the window comes to the front (what you are looking at counts as seen). */
let onWindowFocus: (() => void) | null = null


function applyOnTop(win: BrowserWindow): void {
  win.setAlwaysOnTop(onTop, 'floating')
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 860,
    minHeight: 520,
    title: 'Mothership',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#141416',
    // CLIENT_SESSIONS_E2E: shown without focus, so real keystrokes elsewhere never reach the test.
    show: process.env['CLIENT_SESSIONS_E2E'] !== '1',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  if (process.env['CLIENT_SESSIONS_E2E'] === '1') win.once('ready-to-show', () => win.showInactive())
  applyOnTop(win)
  // Right-click: Copy and Paste (in a terminal too: xterm answers the copy and paste events).
  win.webContents.on('context-menu', (_e, params) => {
    const items: MenuItemConstructorOptions[] = [
      ...(params.isEditable ? [{ role: 'cut' } as const] : []),
      { role: 'copy' },
      { role: 'paste', enabled: params.isEditable || params.editFlags.canPaste },
      ...(params.isEditable ? [{ type: 'separator' } as const, { role: 'selectAll' } as const] : [])
    ]
    Menu.buildFromTemplate(items).popup({ window: win })
  })
  // A page never opens a window or navigates inside the app: its web links go to Brave instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url, (link) => shell.openExternal(link))
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault()
    openInBrowser(url, (link) => shell.openExternal(link))
  })
  win.on('closed', () => {
    if (window === win) window = null
  })
  win.on('focus', () => onWindowFocus?.())
  if (process.env['ELECTRON_RENDERER_URL']) void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  return win
}

function showWindow(): BrowserWindow {
  window ??= createWindow()
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  return window
}

async function main(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  await app.whenReady()
  nativeTheme.themeSource = 'dark'
  // The packaged app takes its icon from build/icon.png; a development run shows it in the Dock too.
  if (!app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'build', 'icon.png'))
  const store = new Store(home)
  await store.load()
  onTop = store.getOnTop()
  // The background hosts own the sessions, so they keep running after the app quits: this
  // version's, and any from before an update that still has sessions open.
  const hostScript = join(import.meta.dirname, 'host.js')
  const host = new Hosts({ home, script: hostScript, build: hostBuild(hostScript) })
  // The clients' projects, looked up at launch and whenever the window asks; the host numbers
  // sessions by project, so it gets them too.
  let projects: Project[] = []
  let sentToHost = ''
  const refreshProjects = oneAtATime(async (): Promise<Project[]> => {
    projects = await findProjects(store.getRoots())
    // The window asks every few seconds; the host only hears when something changed.
    const now = JSON.stringify(projects)
    if (now !== sentToHost) {
      sentToHost = now
      void host.setProjects(projects).catch(() => {
        sentToHost = ''
      })
    }
    return projects
  })
  const profiles = new Profiles(home)
  await profiles.load()
  const work = new Workspace(home, profiles, store)
  const history = oneAtATime(() => work.history())

  const send = (channel: string, ...args: unknown[]): void => window?.webContents.send(channel, ...args)
  // Finished work you have looked at stops asking for you: a session counts as seen while you
  // have it on screen in the focused window, until it changes again.
  const seen = new Seen(join(home, 'seen.json'))
  await seen.load()
  /** The sessions as the host last gave them; null until it has. */
  let latest: LiveSession[] | null = null
  const accounts = accountHandlers(home, work, () => latest ?? [], prefs => send(CH.accountsChanged, prefs))
  // The window is in front, so what it shows is being looked at. The e2e window never takes the
  // focus (it runs beside your own work): the test says when it counts as in front.
  const inFront = (): boolean => (process.env['CLIENT_SESSIONS_E2E'] === '1' ? (globalThis as { e2eInFront?: boolean }).e2eInFront === true : window?.isFocused() === true)
  const withSeen = (list: LiveSession[]): LiveSession[] => {
    latest = list
    accounts.observe(list)
    seen.keep(list.map((s) => s.id))
    return list.map((s) => {
      if (selected === s.id && inFront()) seen.mark(s)
      return { ...s, seen: seen.has(s) }
    })
  }
  const changed = (list: LiveSession[]): void => {
    const shown = withSeen(list)
    send(CH.sessionsChanged, shown)
    const waiting = shown.filter(wantsYou).length
    app.dock?.setBadge(waiting > 0 ? String(waiting) : '')
  }
  // What you look at changed (another session, or the window came to the front): what counts as
  // seen may have too. Only once the host's list is known, so an empty one is never sent in its place.
  const lookedAgain = (): void => {
    if (latest !== null) changed(latest)
  }
  onWindowFocus = lookedAgain
  host.on('changed', changed)
  host.on('data', (id, data, end) => send(CH.data, id, data, end))
  host.on('step', (id, step) => send(CH.step, id, step))
  host.on('needsYou', (session: LiveSession) => {
    // Not for the session you are looking at in a focused window.
    if (window?.isFocused() && selected === session.id) return
    if (!Notification.isSupported()) return
    const where = projectLabel(session.cwd, projects, store.getRoots())
    const note = new Notification({ title: where, subtitle: sessionName(session), body: noticeOf(session), silent: false })
    note.on('click', () => {
      // It is the session you are about to look at: the one on screen before isn't marked seen.
      selected = session.id
      showWindow()
      send(CH.focus, session.id)
    })
    note.show()
  })
  // The host went away (it crashed, or was stopped): reconnect, which starts a new one, retrying
  // until it works.
  let reconnecting = false
  const reconnect = async (): Promise<void> => {
    if (reconnecting) return
    reconnecting = true
    for (let delay = 1000; ; delay = Math.min(delay * 2, 15_000)) {
      await new Promise((r) => setTimeout(r, delay))
      try {
        await host.open()
        await host.setProjects(projects)
        sentToHost = JSON.stringify(projects)
        changed(await host.list())
        break
      } catch (err) {
        console.error('[host] reconnect failed, trying again:', err)
      }
    }
    reconnecting = false
  }
  host.on('lost', () => void reconnect())
  await host.open()
  await refreshProjects()

  const failed = (err: unknown): { ok: false; error: string } => ({ ok: false, error: err instanceof Error ? err.message : String(err) })
  ipcMain.handle(CH.sessions, async () => withSeen(await host.list()))
  ipcMain.handle(CH.snapshot, (_e, id: unknown) => (typeof id === 'string' ? host.snapshot(id) : null))
  ipcMain.handle(CH.steps, (_e, id: unknown) => (typeof id === 'string' ? host.steps(id) : null))
  chatHandlers(home, () => latest?.find(s => s.id === selected), () => window?.webContents, host.chat.bind(host))
  pictureHandlers(
    (id) => id === selected ? latest?.find((session) => session.id === id)?.cwd : undefined,
    (id) => host.steps(id),
    () => window
  )
  ipcMain.handle(CH.create, async (_e, request: unknown): Promise<Result<LiveSession>> => {
    try {
      const start = work.request(request)
      if (start.profileId && accounts.login.active(start.profileId)) throw new Error('Finish signing in before starting this session.')
      return { ok: true, value: await host.start(start) }
    } catch (err) {
      return failed(err)
    }
  })
  ipcMain.on(CH.input, (_e, id: unknown, data: unknown) => {
    if (typeof id === 'string' && typeof data === 'string') host.input(id, data)
  })
  ipcMain.on(CH.relaunch, (_e, id: unknown) => {
    if (typeof id === 'string') host.relaunch(id)
  })
  ipcMain.handle(CH.restart, async (_e, id: unknown): Promise<Result<LiveSession>> => {
    if (typeof id !== 'string') return { ok: false, error: 'Malformed request.' }
    try {
      return { ok: true, value: await host.restart(id) }
    } catch (err) {
      return failed(err)
    }
  })
  ipcMain.on(CH.resize, (_e, id: unknown, cols: unknown, rows: unknown) => {
    if (typeof id === 'string' && typeof cols === 'number' && typeof rows === 'number') host.resize(id, cols, rows)
  })
  ipcMain.handle(CH.close, async (_e, id: unknown) => {
    if (typeof id === 'string') await host.closeSession(id)
  })
  ipcMain.handle(CH.rename, async (_e, claudeId: unknown, name: unknown) => {
    if (typeof claudeId !== 'string' || (name !== null && typeof name !== 'string')) return
    await host.rename(claudeId, name === null ? null : tidyName(name))
  })
  ipcMain.handle(CH.deleteConversation, async (_e, claudeId: unknown, profileId: unknown = 'claude'): Promise<Result<null>> => {
    if (typeof claudeId !== 'string' || typeof profileId !== 'string') return { ok:false, error:'Choose a conversation.' }
    try {
      // Validate the account and provider before touching a running session.
      await work.files(claudeId, profileId)
      for (const s of await host.list()) {
        if (s.claudeId === claudeId && (s.profileId ?? 'claude') === profileId) await host.closeSession(s.id)
      }
      for (const path of await work.files(claudeId, profileId)) await shell.trashItem(path)
      await host.rename(conversationKey({claudeId,profileId}), null)
      return { ok: true, value: null }
    } catch (err) {
      return failed(err)
    }
  })
  ipcMain.on(CH.selected, (_e, id: unknown) => {
    selected = typeof id === 'string' ? id : null
    lookedAgain()
  })
  ipcMain.handle(CH.history, () => history())
  ipcMain.handle(CH.pickFolder, async () => {
    const options = { title: 'Choose the folder for the session', defaultPath: store.getRoots()[0], properties: ['openDirectory' as const] }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.on(CH.reveal, (_e, path: unknown) => {
    if (typeof path !== 'string') return
    void isFolder(path).then(async (yes) => {
      if (yes) await shell.openPath(path)
    })
  })
  ipcMain.on(CH.openLink, (_e, url: unknown) => openInBrowser(url, (link) => shell.openExternal(link)))
  ipcMain.handle(CH.roots, () => store.getRoots())
  ipcMain.handle(CH.setRoots, async (_e, roots: unknown) => {
    if (Array.isArray(roots) && roots.every((r) => typeof r === 'string')) {
      await store.setRoots(roots)
      await refreshProjects()
      changed(await host.list())
    }
  })
  ipcMain.handle(CH.projects, () => refreshProjects())
  ipcMain.handle(CH.hidden, () => store.getHidden())
  ipcMain.handle(CH.setHidden, async (_e, folder: unknown, hide: unknown) => {
    if (typeof folder === 'string' && typeof hide === 'boolean') await store.setHidden(folder, hide)
    return store.getHidden()
  })
  ipcMain.handle(CH.createClient, async (_e, request: unknown): Promise<Result<string>> => {
    const r = request as Partial<NewClient> | null
    if (typeof r?.root !== 'string' || typeof r.client !== 'string' || typeof r.video !== 'string' || (r.agency !== null && typeof r.agency !== 'string')) return { ok: false, error: 'Malformed request.' }
    try {
      const videoPath = await createClient(store.getRoots(), { root: r.root, agency: r.agency ?? null, client: r.client, video: r.video })
      await refreshProjects()
      return { ok: true, value: videoPath }
    } catch (err) {
      return failed(err)
    }
  })
  ipcMain.handle(CH.createVideo, async (_e, clientPath: unknown, name: unknown): Promise<Result<string>> => {
    if (typeof clientPath !== 'string' || typeof name !== 'string') return { ok: false, error: 'Malformed request.' }
    // Only into a client the app knows.
    if (!projects.some((p) => p.clientPath === clientPath)) return { ok: false, error: "That client isn't one of your watched clients." }
    try {
      const videoPath = await createVideo(clientPath, name)
      await refreshProjects()
      return { ok: true, value: videoPath }
    } catch (err) {
      return failed(err)
    }
  })

  const setOnTop = async (on: boolean): Promise<boolean> => {
    onTop = on
    if (window) applyOnTop(window)
    const menuItem = Menu.getApplicationMenu()?.getMenuItemById('on-top')
    if (menuItem) menuItem.checked = on
    send(CH.onTopChanged, on)
    await store.setOnTop(on)
    return on
  }
  ipcMain.handle(CH.onTop, () => onTop)
  ipcMain.handle(CH.setOnTop, (_e, on: unknown) => setOnTop(on === true))

  const stopAll = async (): Promise<void> => {
    const live = (await host.list()).filter((s) => s.state !== 'ended').length
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      buttons: ['Stop sessions and quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: live > 0 ? `Stop ${live} running ${live === 1 ? 'session' : 'sessions'} and quit?` : 'Quit?',
      detail: 'A normal quit keeps sessions running. You can reopen saved conversations from History.'
    })
    if (choice !== 0) return
    await host.shutdown().catch(() => undefined)
    app.quit()
  }
  // Restart All Sessions: every conversation is resumed in a fresh background host (after an
  // update, that is what moves the open sessions onto the new version).
  let restarting = false
  const restartAll = async (): Promise<void> => {
    if (restarting) return
    const live = (await host.list()).filter((s) => s.state !== 'ended')
    if (live.length === 0) return void dialog.showMessageBox({ type: 'info', message: 'No session is open.', detail: 'There is nothing to restart: the next session you start already runs on this version.' })
    const working = live.filter((s) => s.state === 'working').length
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      buttons: [`Restart ${live.length} ${live.length === 1 ? 'session' : 'sessions'}`, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Restart ${live.length} open ${live.length === 1 ? 'session' : 'sessions'}?`,
      detail:
        `Each one stops and its conversation is resumed where it left off, in the same folder with the same name. What is on screen in each terminal is cleared; the conversation itself is kept.` +
        (working > 0 ? `\n\n${working} ${working === 1 ? 'is' : 'are'} working right now and will be interrupted: tell ${working === 1 ? 'it' : 'them'} to continue afterwards, or wait and restart later.` : '')
    })
    if (choice !== 0) return
    restarting = true
    try {
      // The new host learns the projects before any session starts: it numbers sessions by project.
      const { failed } = await restartSessions(host, undefined, async () => {
        await host.setProjects(projects)
        sentToHost = JSON.stringify(projects)
      })
      changed(await host.list())
      if (failed.length > 0) void dialog.showMessageBox({ type: 'warning', message: `${failed.length} ${failed.length === 1 ? 'session' : 'sessions'} could not be started again.`, detail: `${failed.join('\n')}\n\nThe conversations are kept: resume them from their client's list.` })
    } catch (err) {
      void dialog.showMessageBox({ type: 'error', message: 'The sessions could not be restarted.', detail: err instanceof Error ? err.message : String(err) })
    } finally {
      restarting = false
    }
  }
  installMenu(
    (command) => {
      if (command === 'stop-all') void stopAll()
      else if (command === 'restart-all') void restartAll()
      else send(CH.menu, command)
    },
    onTop,
    () => void setOnTop(!onTop)
  )
  app.on('second-instance', () => showWindow())
  // Closing the window keeps the sessions running; the dock icon brings it back.
  app.on('window-all-closed', () => undefined)
  app.on('activate', () => showWindow())
  // Quitting only disconnects: the host keeps every session running until you open the app again.
  app.on('before-quit', () => {
    accounts.login.close()
    host.close()
  })

  window = createWindow()
}

void main()
