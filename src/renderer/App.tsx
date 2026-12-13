import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MenuCommand, NewSession } from '../shared/api'
import { conversationKey, sessionName } from '../shared/names'
import { nextNeedingYou, openOrder, stepFrom, wantsYou } from '../shared/order'
import type { HistoryEntry, LiveSession, Project } from '../shared/types'
import { HistoryView } from './HistoryView'
import { NewClientDialog, NewVideoDialog } from './CreateDialogs'
import { NewSessionDialog } from './NewSessionDialog'
import { SessionView } from './SessionView'
import { SettingsDialog } from './SettingsDialog'
import { Sidebar } from './Sidebar'
import { Accounts } from './Accounts'
import { Home } from './Home'
import { canBackUp, defaultPreferences, providerName, routeProfile } from '../shared/profiles'
import { dispose, knownTerminals, zoomTerminals } from './terminals'
import { zoomChat } from './chat/zoom'

/** How often the client folders are looked up again while the window is on screen. */
const FOLDER_CHECK_MS = 4000

type View = { readonly kind: 'home' } | { readonly kind: 'history' } | { readonly kind: 'session'; readonly id: string }
type Dialog =
  | { readonly kind: 'new'; readonly startIn?: string }
  | { readonly kind: 'settings' }
  | { readonly kind: 'accounts' }
  | { readonly kind: 'new-client' }
  | { readonly kind: 'new-video'; readonly client: string; readonly clientPath: string; readonly existing: readonly string[] }
  | null

export function App(): React.JSX.Element {
  const [prefs, setPrefs] = useState(defaultPreferences)
  const [sessions, setSessions] = useState<LiveSession[]>([])
  const [roots, setRoots] = useState<string[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [view, setView] = useState<View>({ kind: 'home' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [hidden, setHidden] = useState<string[]>([])
  const loadHistory = useCallback(() => void window.api.history().then(setHistory), [])

  const loadSettings = useCallback(async (): Promise<void> => {
    const [r, p, h] = await Promise.all([window.api.roots(), window.api.projects(), window.api.hidden()])
    setRoots(r)
    setProjects(p)
    setHidden(h)
  }, [])
  useEffect(() => {
    void window.api.sessions().then(setSessions)
    void loadSettings()
    return window.api.onSessions(setSessions)
  }, [loadSettings])
  useEffect(() => {
    let active = true
    const off = window.api.onAccounts(setPrefs)
    void window.api.accounts().then(settings => {
      if (!active) return
      setPrefs(settings)
      void window.api.refreshAccounts()
    })
    return () => { active = false; off() }
  }, [])
  const selectDefault = async (id: string): Promise<void> => {
    const account = routeProfile(prefs, id)
    const backup = prefs.profiles.find(p => p.id === prefs.fallbackId)
    const result = await window.api.configure({defaultId:id, threshold:prefs.threshold, fallbackId:backup && canBackUp(account,backup) ? backup.id : null})
    if (!result.ok) setProblem(result.error)
    else setPrefs(result.value)
  }
  // A closed session's terminal goes with it.
  useEffect(() => {
    for (const id of knownTerminals()) if (!sessions.some((s) => s.id === id)) dispose(id)
  }, [sessions])

  const current = view.kind === 'session' ? sessions.find((s) => s.id === view.id) : undefined
  // The order the panel lists the open sessions in, and the keys step through. The one you are on
  // keeps its place while you read it: "seen" moves it down only once you go to another.
  const currentId = current?.id
  const ordered = useMemo(() => openOrder(sessions.map((s) => (s.id === currentId ? { ...s, seen: false } : s))), [sessions, currentId])
  // How many want you, not counting what you have already looked at (the dock badge's number).
  const waiting = useMemo(() => sessions.filter(wantsYou).length, [sessions])
  // Leave a session's page only once that session has gone (a new one may not be listed yet).
  const seen = useRef(new Set<string>())
  useEffect(() => {
    for (const s of sessions) seen.current.add(s.id)
    if (view.kind === 'session' && !current && seen.current.has(view.id)) setView({ kind: 'home' })
  }, [view, current, sessions])
  useEffect(() => window.api.setSelected(current?.id ?? null), [current?.id])
  useEffect(() => window.api.onFocus((id) => setView({ kind: 'session', id })), [])
  // A session that starts or ends changes what there is to resume.
  const liveKey = sessions.map((s) => `${s.claudeId}:${s.state === 'ended'}`).join(',')
  useEffect(loadHistory, [loadHistory, liveKey])
  // New client and video folders show up in the panel by themselves: looked up when the window
  // comes to the front, and every few seconds while it is on screen (Claude makes folders too).
  const loadProjects = useCallback(async (): Promise<void> => {
    const found = await window.api.projects()
    setProjects((old) => (JSON.stringify(old) === JSON.stringify(found) ? old : found))
  }, [])
  useEffect(() => {
    const refresh = (): void => {
      void loadProjects()
      loadHistory()
    }
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadProjects()
    }, FOLDER_CHECK_MS)
    return () => {
      window.removeEventListener('focus', refresh)
      window.clearInterval(timer)
    }
  }, [loadHistory, loadProjects])

  const openNew = useCallback((startIn?: string): void => {
    void loadProjects()
    setDialog({ kind: 'new', startIn })
  }, [loadProjects])

  const start = useCallback(async (cwd: string, opts: Omit<NewSession,'cwd'> = {}): Promise<string | null> => {
    const result = await window.api.create({ cwd, ...opts })
    if (!result.ok) return result.error
    const made = result.value
    setSessions((list) => (list.some((s) => s.id === made.id) ? list : [...list.filter((s) => s.id !== opts.replaces), made]))
    setDialog(null)
    setView({ kind: 'session', id: made.id })
    return null
  }, [])

  // + beside a client or folder: the selected assistant starts there at once, named from your first prompt. A second
  // click while it starts (a double-click on the small +) doesn't start another.
  const starting = useRef(new Set<string>())
  const startIn = useCallback(
    (cwd: string): void => {
      if (starting.current.has(cwd)) return
      starting.current.add(cwd)
      void start(cwd)
        .then((error) => {
          if (error) setProblem(error)
        })
        .finally(() => starting.current.delete(cwd))
    },
    [start]
  )
  const show = (id: string | null): void => {
    if (id !== null) setView({ kind: 'session', id })
  }

  const close = useCallback(async (s: LiveSession): Promise<void> => {
    if (s.state === 'working' && !window.confirm(`${providerName(s.provider ?? 'claude')} is still working in #${s.seq}. Stop it and close the session?`)) return
    await window.api.close(s.id)
  }, [])
  // Delete: after you confirm, the session stops and its conversation goes to the Trash.
  const deleteConversation = useCallback(
    async (claudeId: string, name: string, profileId?: string): Promise<boolean> => {
      if (!window.confirm(`Delete “${name}”?\n\nThis will close the session and move the conversation to the Trash.`)) return false
      const result = await window.api.deleteConversation(claudeId, profileId)
      if (!result.ok) {
        setProblem(`Couldn't delete “${name}”: ${result.error}`)
        return false
      }
      loadHistory()
      return true
    },
    [loadHistory]
  )
  const resumeHistory = (e: HistoryEntry): void => {
    void start(e.cwd, {resume:e.claudeId, profileId:e.profileId ?? 'claude'}).then(error=>{ if (error) setProblem(error) })
  }

  const resumeEnded = async (s: LiveSession): Promise<void> => {
    const resume = s.provider === 'codex' ? s.linked : s.title || s.firstPrompt
    const error = await start(s.cwd, { profileId:s.profileId ?? 'claude', resume:resume ? s.claudeId : undefined, name: resume ? null : s.name, replaces: s.id })
    if (error) setProblem(error)
  }

  // Restart to update: the session stops and its conversation is picked up again on this version.
  const restart = async (s: LiveSession): Promise<void> => {
    const name = sessionName(s)
    const warning = s.state === 'working' ? `Restart “${name}”? This interrupts the current task and any work running in the background.` : `Restart “${name}”? The current terminal will close and saved work will reopen in this folder.`
    if (!window.confirm(warning)) return
    const result = await window.api.restart(s.id)
    if (!result.ok) return setProblem(`Couldn't restart “${name}”: ${result.error}`)
    const made = result.value
    setSessions((list) => (list.some((x) => x.id === made.id) ? list : [...list.filter((x) => x.id !== s.id), made]))
    setView({ kind: 'session', id: made.id })
  }

  // The menu's shortcuts, with the latest state.
  const latest = useRef({ current, close, openNew, ordered })
  latest.current = { current, close, openNew, ordered }
  useEffect(
    () =>
      window.api.onMenu((command: MenuCommand) => {
        const { current: here, close: closeIt, openNew: newIt, ordered: list } = latest.current
        const key = /^session-(\d)$/.exec(command)
        if (key) show(list[Number(key[1]) - 1]?.id ?? null)
        if (command === 'next-session') show(stepFrom(list, here?.id ?? null, 1))
        if (command === 'prev-session') show(stepFrom(list, here?.id ?? null, -1))
        if (command === 'next-needs-you') show(nextNeedingYou(list, here?.id ?? null))
        if (command === 'new-session') newIt()
        if (command === 'new-session-here') newIt(here?.cwd)
        if (command === 'close-session' && here) void closeIt(here)
        if (command === 'history') setView({ kind: 'history' })
        if (command === 'settings') setDialog({ kind: 'settings' })
        if (here && (command === 'text-bigger' || command === 'text-smaller' || command === 'text-reset')) {
          const zoom = document.querySelector('.session-body .chat') ? zoomChat : zoomTerminals
          zoom(command === 'text-bigger' ? 1 : command === 'text-smaller' ? -1 : 0)
        }
      }),
    []
  )

  return (
    <div className="app">
      <div className="titlebar" />
      <PinButton />
      <Sidebar
        prefs={prefs}
        onAccounts={() => setDialog({kind:'accounts'})}
        onHome={() => setView({kind:'home'})}
        onDefault={id=>void selectDefault(id)}
        sessions={ordered}
        waiting={waiting}
        projects={projects}
        roots={roots}
        selected={current?.id ?? null}
        page={view.kind}
        onSelect={(id) => setView({ kind: 'session', id })}
        onNew={() => openNew()}
        onStartIn={startIn}
        onNextNeedsYou={() => show(nextNeedingYou(ordered, current?.id ?? null))}
        onHistory={() => setView({ kind: 'history' })}
        onSettings={() => setDialog({ kind: 'settings' })}
        onRename={(claudeId, name) => void window.api.rename(claudeId, name).then(loadHistory)}
        onDelete={(claudeId, name, profileId) => void deleteConversation(claudeId, name, profileId)}
        history={history}
        onResume={resumeHistory}
        onResumeEnded={(s) => void resumeEnded(s)}
        hidden={hidden}
        onShowFolders={(paths, shown) => {
          // The tick shows at once; the saved list follows.
          setHidden((list) => (shown ? list.filter((h) => !paths.includes(h)) : [...new Set([...list, ...paths])]))
          void (async () => {
            let saved: string[] | null = null
            for (const p of paths) saved = await window.api.setHidden(p, !shown)
            if (saved) setHidden(saved)
          })()
        }}
        onNewClient={() => setDialog({ kind: 'new-client' })}
        onNewVideo={(c) => setDialog({ kind: 'new-video', ...c })}
      />
      <div className="content">
        {problem && (
          <div className="banner is-error" role="alert">
            {problem}
            <button className="link-button" onClick={() => setProblem(null)}>
              Dismiss
            </button>
          </div>
        )}
        {current && (
          <SessionView
            key={current.id}
            session={current}
            prefs={prefs}
            onAccounts={()=>setDialog({kind:'accounts'})}
            roots={roots}
            projects={projects}
            onNewHere={() => openNew(current.cwd)}
            onResume={() => void resumeEnded(current)}
            onRestart={() => void restart(current)}
            onClose={() => void close(current)}
            onRename={(name) => void window.api.rename(conversationKey(current), name)}
            onDelete={() => void deleteConversation(current.claudeId, sessionName(current),current.profileId)}
          />
        )}
        {view.kind === 'history' && (
          <HistoryView
            roots={roots}
            projects={projects}
            sessions={sessions}
            onShow={(id) => setView({ kind: 'session', id })}
            onDelete={deleteConversation}
            onResume={resumeHistory}
          />
        )}
        {view.kind === 'home' && <Home prefs={prefs} sessions={ordered} projects={projects} roots={roots} history={history}
          onNew={openNew} onShow={show} onResume={resumeHistory} onHistory={() => setView({ kind:'history' })}
          onAccounts={()=>setDialog({kind:'accounts'})} onSettings={()=>setDialog({kind:'settings'})} />}
      </div>
      {dialog?.kind === 'new' && <NewSessionDialog history={history} prefs={prefs} projects={projects} roots={roots} sessions={sessions} startIn={dialog.startIn} onStart={(cwd, name, profileId) => start(cwd, { name,profileId })} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'accounts' && <Accounts prefs={prefs} sessions={sessions} current={current} onClose={()=>{setDialog(null);loadHistory()}} />}
      {dialog?.kind === 'settings' && <SettingsDialog onClose={() => setDialog(null)} onSaved={() => void loadSettings()} />}
      {dialog?.kind === 'new-client' && <NewClientDialog roots={roots} projects={projects} onCreated={(dir) => void window.api.projects().then((p) => (setProjects(p), openNew(dir)))} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new-video' && (
        <NewVideoDialog client={dialog.client} clientPath={dialog.clientPath} existing={dialog.existing} onCreated={(dir) => void window.api.projects().then((p) => (setProjects(p), openNew(dir)))} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}

/** Top right: keeps the window above every other window, so it is always in sight. */
function PinButton(): React.JSX.Element {
  const [on, setOn] = useState(false)
  useEffect(() => {
    void window.api.onTop().then(setOn)
    return window.api.onOnTopChanged(setOn)
  }, [])
  const label = on ? 'Unpin: stop keeping Mothership on top (⌥⌘P)' : 'Pin Mothership on top of every window (⌥⌘P)'
  return (
    <button
      className={`pin-button${on ? ' is-on' : ''}`}
      aria-pressed={on}
      aria-label={label}
      title={label}
      onClick={() => {
        setOn(!on)
        void window.api.setOnTop(!on).then(setOn)
      }}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M10.5 1.5 14.5 5.5 12.6 6.3 9.9 9 10.3 12.2 8.9 13.6 6 10.7 2.2 14.5 1.5 13.8 5.3 10 2.4 7.1 3.8 5.7 7 6.1 9.7 3.4Z"
          fill={on ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
      </svg>
      <span>{on ? 'Pinned' : 'Pin'}</span>
    </button>
  )
}
