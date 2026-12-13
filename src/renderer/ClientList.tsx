import { providerName } from '../shared/profiles'
import { useMemo, useRef, useState } from 'react'
import { conversationKey, displayName } from '../shared/names'
import { clientPathOf, projectOf } from '../shared/projects'
import type { HistoryEntry, LiveSession, Project } from '../shared/types'
import { toneOf } from '../shared/order'
import { EditableName, StateDot } from './parts'
import { ClientMark, Icon } from './SidebarArt'
import { clientGroups, parseFolds } from './sidebarModel'
import type { Folds, SidebarClient } from './sidebarModel'
import { agoText } from './time'

interface Props {
  readonly projects: readonly Project[]
  readonly sessions: readonly LiveSession[]
  /** Past conversations, newest first. */
  readonly history: readonly HistoryEntry[]
  /** Folders unticked in Choose folders (clients or folders in them). */
  readonly hidden: readonly string[]
  /** What you typed in Find, in lower case. */
  readonly words: readonly string[]
  readonly now: number
  /** Starts the selected assistant in this folder at once. */
  readonly onStartIn: (folder: string) => void
  readonly onResume: (entry: HistoryEntry) => void
  readonly onRename: (claudeId: string, name: string | null) => void
  readonly onDelete: (claudeId: string, name: string, profileId?: string) => void
  readonly onNewClient: () => void
  readonly onNewVideo: (client: { readonly client: string; readonly clientPath: string; readonly existing: readonly string[] }) => void
}

/** How many past sessions an open client shows before "Show more". */
const PAST_SHOWN = 3
const PAST_MOST = 30

/** What you opened: a client (by its folder) or its folders (the same key with FOLDERS after it). Kept between launches. */
const OPEN_KEY = 'client-sessions.client-folds'
const FOLDERS = '#folders'
function readOpen(): Folds {
  try {
    return parseFolds(localStorage.getItem(OPEN_KEY))
  } catch {
    return {}
  }
}
function saveOpen(open: Folds): void {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify(open))
  } catch {
    // Only a convenience.
  }
}

export function ClientList({ projects, sessions, history, hidden, words, now, onStartIn, onResume, onRename, onDelete, onNewClient, onNewVideo }: Props): React.JSX.Element {
  const [open, setOpen] = useState(readOpen)
  const [more, setMore] = useState<ReadonlySet<string>>(new Set())
  const searching = words.length > 0
  const focusAfterMove = useRef<string | null>(null)
  const change = (patch: Folds): void => {
    const next = { ...open, ...patch }
    setOpen(next)
    saveOpen(next)
  }
  const flip = (key: string, to: boolean): void => change({ [key]: to })
  const favorite = (c: SidebarClient, keyboard: boolean): void => {
    const destination = !c.favorite ? 'favorites' : c.agency ? 'agency:' + c.agency : 'unassigned'
    if (keyboard) focusAfterMove.current = c.key
    change({ ['favorite:' + c.key]: !c.favorite, ...(!searching && { ['fold:' + destination]: false }) })
  }

  // Each client's open sessions and past conversations, wherever in the client they ran.
  const { liveIn, pastIn } = useMemo(() => {
    const liveIn = new Map<string, LiveSession[]>()
    const pastIn = new Map<string, HistoryEntry[]>()
    const openIds = new Set(sessions.filter((s) => s.state !== 'ended').map(conversationKey))
    for (const s of sessions) {
      const key = clientPathOf(s.cwd, projects)
      if (key) liveIn.set(key, [...(liveIn.get(key) ?? []), s])
    }
    for (const e of history) {
      const key = openIds.has(conversationKey(e)) ? null : clientPathOf(e.cwd, projects)
      if (key) pastIn.set(key, [...(pastIn.get(key) ?? []), e])
    }
    return { liveIn, pastIn }
  }, [sessions, history, projects])

  const groups = clientGroups(projects, hidden, pastIn, words, open)
  const count = groups.reduce((n, g) => n + g.clients.length, 0)

  const pastRow = (e: HistoryEntry): React.JSX.Element => {
    const folder = projectOf(e.cwd, projects)
    const inFolder = folder && folder.path !== folder.clientPath ? folder.title : null
    return (
      <div key={conversationKey(e)} className="past-row" role="group" aria-label={displayName(e)}>
        <span className="past-text">
          <EditableName className="past-name" shown={displayName(e)} own={e.name} onSave={(name) => onRename(conversationKey(e), name)} />
          <span className="past-when">
            {providerName(e.provider??'claude')}{e.profileLabel ? ' · '+e.profileLabel : ''} · {agoText(e.lastAt, now)}
            {inFolder ? `, in ${inFolder}` : ''}
          </span>
        </span>
        <button className="resume-button" onClick={() => onResume(e)} title={`Resume ${displayName(e)}`}>
          Resume
        </button>
        {(!e.provider || e.provider === 'claude') && <button className="delete-button" onClick={() => onDelete(e.claudeId, displayName(e), e.profileId)} title="Delete this conversation (to the Trash)" aria-label={`Delete ${displayName(e)}`}>
          <TrashIcon />
        </button>}
      </div>
    )
  }

  return (
    <section className="client-list" aria-label="Clients">
      <header className="zone-head">
        <h2>Clients</h2>
        <span className="zone-count">{count}</span>
        <button className="new-client" aria-label="+ New client" onClick={onNewClient} title="Create a client with its first video">
          <Icon name="add" size={14}/>New client
        </button>
      </header>
      {projects.length === 0 && <p className="panel-empty">No clients found. Check Watched folders or connect your drive.</p>}
      {projects.length > 0 && !count && <p className="panel-empty">{searching ? 'No matching clients.' : 'All clients are hidden. Use Choose folders to show them.'}</p>}
      {groups.map(({ id, label: groupLabel, clients, collapsed }) => (
        <div key={id} className="agency-group" role="group" aria-label={groupLabel}>
          <h3 className="agency-head">
            <button aria-expanded={!collapsed} disabled={searching} aria-label={groupLabel} onClick={() => flip('fold:' + id, !collapsed)}>
              <Icon name="chevron" size={13}/>
              {id === 'favorites' && <Icon name="star" size={13}/>}
              <span className="agency-name">{id === 'unassigned' ? 'No agency' : groupLabel}</span>
              <span className="agency-count">{clients.length}</span>
            </button>
          </h3>
          {!collapsed && clients.map(c => {
            const label = c.agency ? `${c.client} (${c.agency})` : c.client
            const starLabel = c.favorite ? `Remove ${c.client} from Favorites` : `Add ${c.client} to Favorites`
            const isOpen = c.inside || (open[c.key] ?? false)
            const foldersOpen = c.inside ? c.folders.length > 0 : (open[c.key + FOLDERS] ?? false)
            const live = liveIn.get(c.key) ?? []
            const all = more.has(c.key) || c.inside
            const past = c.past.slice(0, all ? PAST_MOST : PAST_SHOWN)
            return (
              <section key={c.key} className={`client${isOpen ? ' is-open' : ''}`} aria-label={label}>
                <div className="client-row">
                  <button className="client-toggle" aria-expanded={isOpen} aria-label={label}
                    onClick={e => c.inside ? e.currentTarget.scrollIntoView({ block: 'nearest' }) : flip(c.key, !isOpen)}>
                    <ClientMark name={c.client}/>
                    <span className="client-name" title={label}>{c.client}</span>
                    {live.length > 0 && <span className="client-dots" title={`${live.length} open`}>
                      {live.slice(0, 3).map(s => <StateDot key={s.id} tone={toneOf(s)}/>)}
                      {live.length > 3 && <span>+{live.length - 3}</span>}
                    </span>}
                    {c.favorite && c.agency && <span className="favorite-agency">{c.agency}</span>}
                  </button>
                  <button className="favorite-button" aria-label={starLabel} title={starLabel} aria-pressed={c.favorite}
                    ref={button => {
                      if (button && focusAfterMove.current === c.key) {
                        focusAfterMove.current = null
                        button.focus()
                      }
                    }}
                    onClick={e => favorite(c, e.detail === 0)}>
                    <Icon name="star" size={15}/>
                  </button>
                  <button className="start-here" aria-label={`New session in the ${c.client} client folder`}
                    title={`New session in ${c.client}`} onClick={() => onStartIn(c.key)}>
                    <Icon name="add"/>
                  </button>
                </div>
                {isOpen && (
                  <div className="client-body">
                    {past.map(pastRow)}
                    {c.past.length === 0 && !c.inside && <p className="client-empty">No past sessions here yet.</p>}
                    {!c.inside && c.past.length > PAST_SHOWN && (
                      <button className="link-button more-past" onClick={() => setMore((old) => new Set(all ? [...old].filter((k) => k !== c.key) : [...old, c.key]))}>
                        {all ? 'Show fewer' : `Show ${Math.min(c.past.length, PAST_MOST) - PAST_SHOWN} more`}
                      </button>
                    )}
                    {(c.folders.length > 0 || !c.inside) && (
                      <button className="folders-toggle" aria-expanded={foldersOpen} onClick={() => !c.inside && flip(c.key + FOLDERS, !foldersOpen)}>
                        <Icon name="chevron" size={13}/>
                        Folders
                        <span className="zone-count">{c.folders.length}</span>
                      </button>
                    )}
                    {foldersOpen && (
                      <div className="folder-list">
                        {c.folders.map((p) => (
                          <div key={p.path} className={`folder-row is-${p.kind}`} role="group" aria-label={`${c.client} › ${p.title}`}>
                            <Icon name={p.kind} size={14}/>
                            <span className="folder-name">{p.title}</span>
                            <button className="start-here" aria-label={`New session in ${c.client} › ${p.title}`} title={`New session in ${p.title}`} onClick={() => onStartIn(p.path)}>
                              <Icon name="add" size={15}/>
                            </button>
                          </div>
                        ))}
                        {!c.inside && (
                          <button className="link-button new-video" aria-label={`New video for ${c.client}`} title={`New video folder for ${c.client}`} onClick={() => onNewVideo({ client: c.client, clientPath: c.key, existing: c.folderNames })}>
                            + New video folder
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      ))}
    </section>
  )
}

function TrashIcon(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.6 6.5v4.5M9.4 6.5v4.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
