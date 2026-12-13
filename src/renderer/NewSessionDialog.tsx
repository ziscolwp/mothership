// "New session": a name (optional) and a folder of a client. The session runs in that folder
// itself; any other folder can still be chosen. From a folder's +, the folder is chosen.

import { useEffect, useRef, useState } from 'react'
import type { Preferences } from '../shared/profiles'
import { providerName, routeProfile } from '../shared/profiles'
import { AssistantPicker } from './Accounts'
import { sessionName, tidyName } from '../shared/names'
import { clientsOf, projectLabel, projectOf, seqKey } from '../shared/projects'
import type { HistoryEntry, LiveSession, Project } from '../shared/types'

interface Props {
  readonly history: readonly HistoryEntry[]
  readonly prefs: Preferences
  readonly projects: readonly Project[]
  readonly roots: readonly string[]
  readonly sessions: readonly LiveSession[]
  /** The folder it starts in, when opened from a project's + or "New session here". */
  readonly startIn?: string
  readonly onStart: (cwd: string, name: string | null, profileId: string) => Promise<string | null>
  readonly onClose: () => void
}

export function NewSessionDialog({ history, prefs, projects, roots, sessions, startIn, onStart, onClose }: Props): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [choice, setChoice] = useState<string>()
  const account = routeProfile(prefs,choice)
  const [cwd, setCwd] = useState<string | null>(startIn ?? null)
  const [picking, setPicking] = useState(startIn === undefined)
  const [name, setName] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => dialog.current?.showModal(), [])
  const recent: Project[] = []
  const seen = new Set<string>()
  for (const {cwd: path} of [...sessions, ...history]) {
    const project = projectOf(path, projects)
    if (project && !seen.has(project.path)) {
      seen.add(project.path)
      recent.push(project)
      if (recent.length === 6) break
    }
  }

  const chosen = cwd === null ? null : projectOf(cwd, projects)
  const key = cwd === null ? null : seqKey(cwd, projects)
  const here = key === null ? [] : sessions.filter((s) => seqKey(s.cwd, projects) === key).sort((a, b) => a.seq - b.seq)
  const seq = Math.max(0, ...here.map((s) => s.seq)) + 1
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const clients = clientsOf(projects)
    .map((c) => ({ ...c, projects: c.projects.filter((p) => words.every((w) => `${c.client} ${c.agency ?? ''} ${p.name}`.toLowerCase().includes(w))) }))
    .filter((c) => c.projects.length > 0)

  const pick = (folder: string): void => {
    setCwd(folder)
    setError(null)
  }
  const start = async (): Promise<void> => {
    if (cwd === null || busy) return
    setBusy(true)
    const problem = await onStart(cwd, tidyName(name), account.id)
    setBusy(false)
    if (problem) setError(problem)
  }

  return (
    <dialog ref={dialog} className="dialog new-session" aria-label="New session" onClose={onClose}>
      <h2>New session</h2>
      <div className="field"><span>Assistant</span><AssistantPicker prefs={prefs} value={account.id} onChange={setChoice}/></div>
      {choice === undefined && account.id!==prefs.defaultId && <p className="muted">Your default account reached its weekly threshold. This session will use your backup.</p>}
      <label className="field">
        <span>Name</span>
        <input value={name} placeholder="Optional. Leave blank to name it automatically." onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && cwd !== null && void start()} autoFocus />
      </label>
      <div className="field">
        <span>Folder</span>
        <div>
          {cwd !== null && (
            <div className="chosen">
              <strong title={cwd}>{projectLabel(cwd, projects, roots)}</strong>
              {!picking && (
                <button className="link-button" onClick={() => setPicking(true)}>
                  Change
                </button>
              )}
              <div className="runs-in" title={cwd}>Runs in {cwd}</div>
            </div>
          )}
          {picking && (
            <div className="picker">
              <input type="search" className="picker-search" placeholder="Find a client, video or folder" aria-label="Find a project" value={query} onChange={(e) => setQuery(e.target.value)} />
              {recent.length > 0 && words.length === 0 && (
                <>
                  <h3>Recent</h3>
                  <div className="recent">
                    {recent.map((p) => (
                      <button key={p.path} className={`chip${cwd === p.path ? ' is-on' : ''}`} onClick={() => pick(p.path)}>
                        {p.name === p.client ? p.client : `${p.client} › ${p.title}`}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="project-picker" role="listbox" aria-label="Projects">
                {clients.length === 0 && <p className="muted">{projects.length === 0 ? 'No client folders found under the watched folders.' : 'No folder matches.'}</p>}
                {clients.map((c) => (
                  <div key={c.key} className="picker-client">
                    <h3>
                      {c.client}
                      {c.agency && <span className="agency">{c.agency}</span>}
                    </h3>
                    <div className="recent">
                      <button role="option" aria-selected={cwd === c.key} className={`chip client-chip${cwd === c.key ? ' is-on' : ''}`} title={c.key} onClick={() => pick(c.key)}>
                        Client folder
                      </button>
                      {c.projects
                        .filter((p) => p.path !== c.key)
                        .map((p) => (
                          <button key={p.path} role="option" aria-selected={cwd === p.path} className={`chip${p.kind === 'folder' ? ' folder-chip' : ''}${cwd === p.path ? ' is-on' : ''}`} title={p.path} onClick={() => pick(p.path)}>
                            {p.title}
                          </button>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
              <button
                className="link-button"
                onClick={() =>
                  void window.api.pickFolder().then((p) => {
                    if (p) pick(p)
                  })
                }
              >
                Use another folder…
              </button>
            </div>
          )}
        </div>
      </div>
      {cwd !== null && (
        <p className="hint">
          {here.length > 0 ? `${here.length} already open in ${chosen?.kind === 'video' ? 'this video' : 'this folder'}: ${here.map((s) => sessionName(s)).join(', ')}. ` : ''}
          {name.trim() === '' && seq > 1 ? `This one starts as “New session ${seq}”.` : ''}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <span className="spacer" />
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={cwd === null || busy} onClick={() => void start()}>
          Start {providerName(account.provider)}
        </button>
      </div>
    </dialog>
  )
}
