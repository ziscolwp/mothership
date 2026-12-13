import { useEffect, useRef, useState } from 'react'
import { clientsOf } from '../shared/projects'
import type { HistoryEntry, LiveSession, Project } from '../shared/types'
import { ClientList } from './ClientList'
import { FoldersPanel } from './FoldersPanel'
import { OpenSessions } from './OpenSessions'
import { useNow } from './parts'
import type { Preferences } from '../shared/profiles'
import { activeUsage, providerName, routeProfile } from '../shared/profiles'
import { accountLabel } from './Accounts'
import { Icon, Orbit } from './SidebarArt'
import { sessionMatches } from './sidebarModel'
import logo from './assets/logo.png'

export type Page = 'session' | 'history' | 'home'

interface Props {
  readonly prefs: Preferences
  readonly onAccounts: () => void
  readonly onHome: () => void
  readonly onDefault: (id:string) => void
  /** The open sessions, in their order (what wants you first). */
  readonly sessions: readonly LiveSession[]
  /** How many open sessions want you (a question, or work you haven't looked at). */
  readonly waiting: number
  readonly projects: readonly Project[]
  readonly roots: readonly string[]
  readonly selected: string | null
  readonly page: Page
  readonly onSelect: (id: string) => void
  /** Opens New session, to name it or pick any folder. */
  readonly onNew: () => void
  /** Starts the selected assistant in this folder at once. */
  readonly onStartIn: (folder: string) => void
  /** Shows the next session that needs you. */
  readonly onNextNeedsYou: () => void
  readonly onHistory: () => void
  readonly onSettings: () => void
  readonly onRename: (claudeId: string, name: string | null) => void
  /** Delete a past conversation (asks first; it goes to the Trash). */
  readonly onDelete: (claudeId: string, name: string, profileId?: string) => void
  /** Past conversations, newest first. */
  readonly history: readonly HistoryEntry[]
  /** Picks a past conversation up again in its own folder. */
  readonly onResume: (entry: HistoryEntry) => void
  /** Picks an ended session's conversation up again, in its place. */
  readonly onResumeEnded: (session: LiveSession) => void
  /** Folders you unticked in Choose folders (clients or folders in them). */
  readonly hidden: readonly string[]
  readonly onShowFolders: (paths: readonly string[], shown: boolean) => void
  readonly onNewClient: () => void
  readonly onNewVideo: (client: { readonly client: string; readonly clientPath: string; readonly existing: readonly string[] }) => void
}

export function Sidebar({ prefs, onAccounts, onHome, onDefault, sessions, waiting, projects, roots, selected, page, onSelect, onNew, onStartIn, onNextNeedsYou, onHistory, onSettings, onRename, onDelete, history, onResume, onResumeEnded, hidden, onShowFolders, onNewClient, onNewVideo }: Props): React.JSX.Element {
  const now = useNow()
  const chosen = routeProfile(prefs, prefs.defaultId)
  const next = routeProfile(prefs)
  const usage = activeUsage(chosen)
  const high = !!usage && usage.usedPercent >= prefs.threshold
  const [query, setQuery] = useState('')
  const [choosing, setChoosing] = useState(false)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = sessions.filter(s => sessionMatches(s, projects, roots, words))
  const hiddenSet = new Set(hidden)
  const hiddenCount = clientsOf(projects).filter((c) => hiddenSet.has(c.key)).length + projects.filter((p) => hiddenSet.has(p.path) && !hiddenSet.has(p.clientPath)).length
  const search = useRef<HTMLInputElement>(null)
  const previous = useRef<HTMLElement | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const scrollBeforeSearch = useRef(0)
  const chooser = useRef<HTMLButtonElement>(null)
  const lastSelected = useRef(selected)
  const visible = selected && found.some(s => s.id === selected) ? selected : null
  useEffect(() => {
    // A menu shortcut can switch to a session the current search excludes.
    if (selected && lastSelected.current !== selected && !visible) setQuery('')
    lastSelected.current = selected
  }, [selected, visible])
  useEffect(() => {
    const find = (e: KeyboardEvent): void => {
      if (!e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return
      e.preventDefault()
      e.stopPropagation()
      setChoosing(false)
      if (document.activeElement !== search.current) {
        previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      }
      search.current?.focus()
      search.current?.select()
    }
    window.addEventListener('keydown', find, true)
    return () => window.removeEventListener('keydown', find, true)
  }, [])
  useEffect(() => {
    list.current?.scrollTo(0, query ? 0 : scrollBeforeSearch.current)
  }, [query])
  const chooseLabel = hiddenCount > 0 ? `Choose folders (${hiddenCount} hidden)` : 'Choose folders'

  return (
    <nav className="sidebar" aria-label="Clients and sessions">
      <div className="sidebar-top">
        <button className="workspace-brand" aria-label="Home" title="Home" onClick={onHome}>
          <img src={logo} alt=""/>Mothership
        </button>
        <div className="sidebar-profile">
          <div className="assistant-select">
            <span className={'provider-mark ' + chosen.provider} aria-hidden="true" />
            <span className="assistant-identity" aria-hidden="true">
              <strong>{providerName(chosen.provider)}{!chosen.builtin && ' · ' + chosen.label}</strong>
              {chosen.status?.email && <small>{chosen.status.email}</small>}
            </span>
            <select value={prefs.defaultId} onChange={e => onDefault(e.target.value)} aria-label="Default assistant" title={'Default for new sessions · ' + accountLabel(chosen)}>
              {prefs.profiles.map(p => <option key={p.id} value={p.id}>{accountLabel(p)}</option>)}
            </select>
            <Icon name="swap" size={14}/>
          </div>
          <button onClick={onAccounts}><Icon name="accounts"/>Accounts</button>
        </div>
        {usage && <button onClick={onAccounts} className={'weekly-line' + (high ? ' high' : '')} title="View usage and account limits">
          <span>Weekly usage</span>
          <progress aria-label="Used this week" value={usage.usedPercent} max={100}/>
          <strong>{Math.round(usage.usedPercent)}%</strong>
          {next.id !== chosen.id && <span className="next-account" title={accountLabel(next)}>Next · {accountLabel(next)}</span>}
        </button>}
        <button className="primary new-button" aria-label="+ New session" onClick={onNew} title={'Start with ' + accountLabel(next) + ' (⌘N)'}>
          <Icon name="add" size={17}/>New session<Orbit/><kbd aria-hidden="true">⌘N</kbd>
        </button>
        <div className="sidebar-find">
          <Icon name="search"/>
          <input ref={search} className="sidebar-search" type="search" placeholder="Find a client or session" aria-label="Find a client or session"
            aria-keyshortcuts="Meta+K" value={query} onChange={e => {
              if (!query) scrollBeforeSearch.current = list.current?.scrollTop ?? 0
              setQuery(e.target.value)
            }}
            onKeyDown={e => {
              if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
              e.preventDefault()
              setQuery('')
              if (previous.current?.isConnected) previous.current.focus()
              previous.current = null
            }}
          />
          {query ? <button aria-label="Clear search" onClick={() => { setQuery(''); search.current?.focus() }}>
            <Icon name="close"/>
          </button> : <kbd aria-hidden="true">⌘K</kbd>}
        </div>
      </div>

      <OpenSessions
        sessions={found}
        total={sessions.length}
        keyOf={(id) => {
          const at = sessions.findIndex((s) => s.id === id)
          return at === -1 ? null : at + 1
        }}
        projects={projects}
        roots={roots}
        selected={page === 'session' ? visible : null}
        now={now}
        onSelect={onSelect}
        onRename={onRename}
        onResumeEnded={onResumeEnded}
        onNextNeedsYou={() => { setQuery(''); onNextNeedsYou() }}
        waiting={waiting}
      />

      <div ref={list} className="panel-scroll">
        <ClientList projects={projects} sessions={sessions} history={history} hidden={hidden} words={words} now={now} onStartIn={onStartIn} onResume={onResume} onRename={onRename} onDelete={onDelete} onNewClient={onNewClient} onNewVideo={onNewVideo} />
      </div>

      {choosing && <FoldersPanel projects={projects} hidden={hidden} onShow={onShowFolders} onClose={() => { setChoosing(false); chooser.current?.focus() }} />}
      <div className="sidebar-bottom">
        <button aria-current={page === 'history' ? 'page' : undefined} onClick={onHistory} title="Every past conversation (⌘Y)">
          <Icon name="history"/>All history
        </button>
        <button ref={chooser} aria-expanded={choosing} onClick={() => setChoosing(!choosing)} aria-label={chooseLabel} title={chooseLabel}>
          <Icon name="folders"/>Choose folders{hiddenCount > 0 && <span className="zone-count">{hiddenCount}</span>}
        </button>
        <button aria-label="Watched folders…" onClick={onSettings} title="Watched folders (⌘,)">
          <Icon name="settings" size={17}/>
        </button>
      </div>
    </nav>
  )
}
