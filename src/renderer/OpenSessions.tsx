// The top of the left panel: every open session, always in sight, grouped by what it wants from
// you. Asks you (blocked on your answer), Working, To review (finished, not looked at yet), Idle.
// A session moves up by itself when it starts working or asks; each row says what it is doing.

import { useEffect, useRef, useState } from 'react'
import { ClientMark } from './SidebarArt'
import { providerName } from '../shared/profiles'
import { conversationKey, sessionName } from '../shared/names'
import { BUCKET_LABEL, BUCKETS, bucketOf, TONE_LABEL, toneOf } from '../shared/order'
import type { Bucket } from '../shared/order'
import { projectOf, clientFolderOf, whereLabel } from '../shared/projects'
import type { LiveSession, Project } from '../shared/types'
import { EditableName, StateDot } from './parts'
import { ago } from './time'

interface Props {
  /** The open sessions to show, in their order. */
  readonly sessions: readonly LiveSession[]
  /** How many are open in all (more than are shown while you search). */
  readonly total: number
  /** Each open session's place in the full order (1 for the first), for its ⌘ key. */
  readonly keyOf: (id: string) => number | null
  readonly projects: readonly Project[]
  readonly roots: readonly string[]
  readonly selected: string | null
  readonly now: number
  readonly onSelect: (id: string) => void
  readonly onRename: (claudeId: string, name: string | null) => void
  readonly onResumeEnded: (session: LiveSession) => void
  /** Shows the next session that wants you. */
  readonly onNextNeedsYou: () => void
  /** How many of all the open sessions want you (a question, or work to review). */
  readonly waiting: number
}

/** The line under a row: its question, what it is doing, or what it said when it finished. */
function detailOf(s: LiveSession, bucket: Bucket): string | null {
  if (bucket === 'asks') return (s.wait === 'question' ? s.said : null) ?? s.reason
  if (bucket === 'working') return s.activity ?? (s.wait === 'background' ? s.reason : null)
  if (bucket === 'review') return s.said ?? s.reason
  // A question you have read but not answered keeps showing.
  return s.wait === 'question' && s.state === 'needs-you' ? (s.said ?? null) : null
}

export function OpenSessions({ sessions, total, keyOf, projects, roots, selected, now, onSelect, onRename, onResumeEnded, onNextNeedsYou, waiting }: Props): React.JSX.Element {
  const current = useRef<HTMLElement>(null)
  // A keyboard jump can select a row outside the pane. Activity updates should never move it.
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }) }, [selected])
  // Moving a row between parents unmounts its input. Keep its group until the edit ends,
  // while the status and activity text continue to reflect the live session.
  const [editing, setEditing] = useState<{ readonly id: string; readonly group: Bucket } | null>(null)
  useEffect(() => {
    if (editing && !sessions.some(s => s.id === editing.id)) setEditing(null)
  }, [editing, sessions])
  const groupOf = (s: LiveSession): Bucket => editing?.id === s.id ? editing.group : bucketOf(s)
  const groups = BUCKETS.map(bucket => ({ bucket, rows: sessions.filter(s => groupOf(s) === bucket) })).filter(g => g.rows.length > 0)
  return (
    <section className="open-sessions" aria-label="Open sessions">
      <header className="zone-head">
        <h2>Open sessions</h2>
        {total > 0 && <span className="zone-count">{sessions.length < total ? `${sessions.length}/${total}` : total}</span>}
        {waiting > 0 && (
          <button className="needs-jump" onClick={onNextNeedsYou} title="Show the next session that asks you something or has work to review (⌘J)">
            {waiting} need{waiting === 1 ? 's' : ''} you
          </button>
        )}
      </header>
      {total === 0 && <p className="panel-empty">Nothing open. Start a new session or open a client to resume one.</p>}
      {total > 0 && sessions.length === 0 && <p className="panel-empty">No open session matches.</p>}
      {groups.map(({ bucket, rows }) => (
        <div key={bucket} className={`session-group is-${bucket}`} role="group" aria-label={BUCKET_LABEL[bucket]}>
          {rows.map((s) => {
            const key = keyOf(s.id)
            const since = ago(s.changedAt, now)
            const tone = toneOf(s)
            const detail = detailOf(s, bucketOf(s))
            const place = whereLabel(s.cwd, projects, roots)
            const client = (projectOf(s.cwd, projects) ?? clientFolderOf(s.cwd, projects))?.client
            const title = sessionName(s)
            const state = TONE_LABEL[tone]
            const active = selected === s.id
            return (
              <article
                key={s.id}
                ref={active ? current : undefined}
                aria-label={`${title}, ${state}`}
                aria-current={active ? 'true' : undefined}
                className={`session-row is-${tone}`}
                title={bucket === 'idle' && s.said ? s.said : s.state === 'shell' ? 'The assistant has exited. You can still use this terminal.' : undefined}
                onClick={() => onSelect(s.id)}
              >
                <button className="row-select" aria-label={`${title}, ${place}, ${state}`} aria-current={active ? 'true' : undefined}/>
                <ClientMark name={client ?? place}/>
                <EditableName className="row-name" shown={title} own={s.name}
                  onEditingChange={on => setEditing(on ? { id: s.id, group: bucket } : null)}
                  onSave={name => onRename(conversationKey(s), name)} />
                {key !== null && key <= 9 && <kbd className="row-key" title={`Show this session (⌘${key})`}>⌘{key}</kbd>}
                <span className="row-meta">
                  <span className="row-where" title={place}>{place}</span>
                  <span className="row-provider">{providerName(s.provider ?? 'claude')}</span>
                  {s.stale === true && s.state !== 'ended' && (
                    <span className="row-stale" title="Open this session to restart it on the new version when ready.">↻</span>
                  )}
                </span>
                <div className={`row-status is-${tone}`}>
                  <span className="row-state">
                    {tone === 'working'
                      ? <span className="working-bars" aria-hidden="true"><i/><i/><i/><i/></span>
                      : <StateDot tone={tone}/>}
                    {state}
                  </span>
                  {detail && <span className="row-detail" title={detail}>{detail}</span>}
                  {since !== 'now' && <span className="row-time">{since}</span>}
                </div>
                {s.state === 'ended' && (
                  <button
                    className="row-resume"
                    onClick={(e) => {
                      e.stopPropagation()
                      onResumeEnded(s)
                    }}
                  >
                    Resume
                  </button>
                )}
              </article>
            )
          })}
        </div>
      ))}
    </section>
  )
}
