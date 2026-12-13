// Chat and Terminal share a single live session and its project panels.

import { useEffect, useRef, useState } from 'react'
import { activeUsage, providerName } from '../shared/profiles'
import type { Preferences } from '../shared/profiles'
import { ImageViewer } from './ImageViewer'
import { accountLabel } from './Accounts'
import { sessionName } from '../shared/names'
import { toneOf } from '../shared/order'
import { projectLabel, projectOf } from '../shared/projects'
import type { LiveSession, Project } from '../shared/types'
import { ActivityPanel, useSteps } from './ActivityPanel'
import { EditableName, StatePill, useNow } from './parts'
import { attach, focusTerminal } from './terminals'
import { agoText } from './time'
import { Chat } from './chat/Chat'
import { useChatMode } from './chat/useChat'

interface Props {
  readonly prefs: Preferences
  readonly onAccounts: () => void
  readonly session: LiveSession
  readonly roots: readonly string[]
  readonly projects: readonly Project[]
  readonly onNewHere: () => void
  readonly onResume: () => void
  /** Stops it and picks its conversation up again on this version of the app. */
  readonly onRestart: () => void
  readonly onClose: () => void
  readonly onRename: (name: string | null) => void
  readonly onDelete: () => void
}

const ACTIVITY_KEY = 'activity-open'

type Panel = 'activity' | 'images' | null
function savedOpen(): Panel {
  try {
    const saved = localStorage.getItem(ACTIVITY_KEY)
    return saved === 'no' ? null : saved === 'images' ? 'images' : 'activity'
  } catch {
    return 'activity'
  }
}

export function SessionView({ session, prefs, onAccounts, roots, projects, onNewHere, onResume, onRestart, onClose, onRename, onDelete }: Props): React.JSX.Element {
  const now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const here = projectOf(session.cwd, projects)?.kind === 'video' ? 'video' : 'folder'
  const steps = useSteps(session.id)
  const provider = session.provider ?? 'claude'
  const profile = prefs.profiles.find(p=>p.id===(session.profileId ?? provider))
  const assistant = providerName(provider)
  const usage = profile && activeUsage(profile)
  const [terminalPanel, setTerminalPanel] = useState(savedOpen)
  const [chatPanel, setChatPanel] = useState<Panel>(null)
  useEffect(() => {
    if (!box.current) return
    return attach(session.id, box.current)
  }, [session.id])
  const mode = useChatMode(session)
  const hideTerminal = mode.active || mode.loading
  const open = hideTerminal ? chatPanel : terminalPanel
  const wasChat = useRef(false)
  useEffect(() => {
    // A surprise approval or shell must never receive the rest of a sentence typed in Chat.
    if (!hideTerminal && !wasChat.current) focusTerminal(session.id)
    if (!mode.loading) wasChat.current = mode.active
  }, [hideTerminal, mode.active, mode.loading, session.id])
  const showTerminal = (): void => {
    mode.select(true)
    requestAnimationFrame(()=>focusTerminal(session.id))
  }
  const toggle = (panel: Panel): void => {
    const next = panel === open ? null : panel
    if (hideTerminal) {
      setChatPanel(next)
      if (!next) requestAnimationFrame(()=>box.current?.parentElement?.querySelector<HTMLTextAreaElement>('.chat textarea')?.focus())
      return
    }
    setTerminalPanel(next)
    if (next !== 'images') requestAnimationFrame(() => focusTerminal(session.id))
    try {
      localStorage.setItem(ACTIVITY_KEY, next ?? 'no')
    } catch {
      // Not remembered this time.
    }
  }
  // Shown until you answer, also once you have read it.
  const asks = !hideTerminal && session.state === 'needs-you' && session.wait !== 'turn'
  const question = session.wait === 'question' ? session.said : null
  // What its last turn left running, while that still says something (Claude isn't on a new turn).
  const running = session.running && (session.state === 'needs-you' || session.wait === 'background') ? session.running : null
  const startAgain = (): void => {
    window.api.relaunch(session.id)
    focusTerminal(session.id)
  }

  return (
    <main className="session-view" aria-label={`Session ${sessionName(session)}`}>
      <header className="session-head">
        <div className="session-place">
          <button className="session-where" onClick={()=>window.api.reveal(session.cwd)} title={'Show in Finder · '+session.cwd}>
            {projectLabel(session.cwd, projects, roots)}
          </button>
          <span>/</span>
          <button onClick={onAccounts} className="session-account" title={profile ? accountLabel(profile) + ' · Manage accounts' : 'Manage accounts'}>
            <span aria-hidden className={'provider-mark '+provider}/>
            <span className="session-identity">{profile ? accountLabel(profile) : assistant}</span>
          </button>
          <span className="session-meta">Started {agoText(session.startedAt, now)}{running ? ' · '+running+' still running' : ''}</span>
        </div>
        <div className="session-title">
          <EditableName className="head-name" shown={sessionName(session)} own={session.name} onSave={onRename} buttonText="Rename" />
          <StatePill tone={toneOf(session)} />
        </div>
        <div className="session-tools">
          {session.state !== 'shell' && session.state !== 'ended' && (
            <div className="panel-controls view-switch" role="group" aria-label="Conversation view">
              <button aria-pressed={hideTerminal} disabled={!mode.available} onClick={()=>mode.select(false)}
                title={mode.available ? 'Read and reply in Chat' : 'Chat is available when the assistant is ready for a message'}>
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden><path d="M4 2.2h8a2.5 2.5 0 0 1 2.5 2.5v5A2.5 2.5 0 0 1 12 12.2H7L3 15v-3.1A2.5 2.5 0 0 1 1.5 9.7v-5A2.5 2.5 0 0 1 4 2.2Z"/></svg>
                Chat
              </button>
              <button aria-pressed={!hideTerminal} onClick={showTerminal} title="Show the assistant’s full controls">Terminal</button>
            </div>
          )}
          <div className="panel-controls">
            <button aria-pressed={open==='activity' && steps!=null} disabled={steps===null} onClick={()=>toggle('activity')} title="Show the latest steps">Activity</button>
            <button aria-pressed={open==='images'} aria-label="Images" onClick={()=>toggle('images')} title="Browse session and project images">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden><rect x="1" y="2" width="14" height="12" rx="2"/><path d="M1 12L5 8L8 11L11 7L15 11"/><circle cx="5" cy="5.5" r=".8"/></svg>
              Images
            </button>
          </div>
          <button onClick={onNewHere} aria-label={'+ New session in this '+here} title="Start another assistant here (⌘T)">+ New here</button>
          <button onClick={onClose} title="Close (⌘W)">Close</button>
          <details className="more-tools" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}>
            <summary title="Session options" aria-label="Session options">•••</summary>
            <div>
              <button onClick={()=>window.api.reveal(session.cwd)}>Open folder</button>
              {provider==='claude' && <button className="danger" onClick={onDelete}>Delete conversation</button>}
            </div>
          </details>
        </div>
      </header>
      {usage && usage.usedPercent>=prefs.threshold && <div className="banner is-asks">
        <span>{profile && accountLabel(profile)} has used {Math.round(usage.usedPercent)}% of this week’s limit. This session stays on this account.</span>
        <button onClick={onNewHere}>Choose another account</button>
      </div>}
      {asks && (
        <div className="banner is-asks">
          <strong>{session.reason ?? 'Asks you'}</strong>
          {question && <span className="banner-said">{question}</span>}
          {session.wait==='ask' && <button onClick={()=>focusTerminal(session.id)}>Use keyboard here</button>}
        </div>
      )}
      {!hideTerminal && session.state === 'working' && session.wait === 'background' && session.reason && <div className="banner is-waiting">{session.reason}. It carries on by itself when they finish.</div>}
      {session.state === 'shell' && (
        <div className="banner is-shell">
          <span>
            {assistant} has exited{session.exitCode!==null && session.exitCode!==0 ? ' (code '+session.exitCode+')' : ''}. You can still use this folder in the terminal.
          </span>
          <button className="primary" onClick={startAgain} title="Types the command that picks this conversation up again, in the terminal below">
            Start {assistant} again
          </button>
          <button onClick={onClose}>Close</button>
        </div>
      )}
      {session.stale === true && !hideTerminal && session.state !== 'ended' && (
        <div className="banner is-stale">
          <span>This session is on the previous version. Restart it to get the update when you’re ready.</span>
          <button onClick={onRestart}>Restart to update</button>
        </div>
      )}
      {session.state === 'ended' && (
        <div className="banner is-ended">
          The terminal has closed{session.exitCode !== null && session.exitCode !== 0 ? ` (code ${session.exitCode})` : ''}.
          <button className="primary" onClick={onResume}>
            {provider === 'codex' && !session.linked ? 'Start Codex' : 'Resume conversation'}
          </button>
          <button onClick={onClose}>Close</button>
        </div>
      )}
      <div className="session-body">
        <div className={'terminal-box'+(hideTerminal ? ' behind-chat' : '')} inert={hideTerminal} ref={box} />
        {mode.loading && <p className="chat-loading" role="status">Opening {assistant}…</p>}
        {mode.active && <Chat key={session.claudeId} session={session} steps={steps ?? []}
          project={projectLabel(session.cwd, projects, roots)} onTerminal={showTerminal} onRestart={onRestart}/>}
        {open && (open === 'images' || steps != null) && <ActivityPanel session={session} mode={open} steps={steps ?? []} />}
      </div>
      <ImageViewer id={session.id} />
    </main>
  )
}
