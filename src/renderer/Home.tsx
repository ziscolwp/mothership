import { conversationKey, displayName, sessionName } from '../shared/names'
import { projectLabel } from '../shared/projects'
import { activeUsage, providerName, routeProfile } from '../shared/profiles'
import type { Preferences } from '../shared/profiles'
import type { HistoryEntry, LiveSession, Project } from '../shared/types'
import { accountLabel } from './Accounts'
import { agoText } from './time'
import { useNow } from './parts'
import logo from './assets/logo.png'

interface Props {
  readonly prefs: Preferences
  readonly sessions: readonly LiveSession[]
  readonly projects: readonly Project[]
  readonly roots: readonly string[]
  readonly history: readonly HistoryEntry[]
  readonly onNew: (folder?: string) => void
  readonly onHistory: () => void
  readonly onSettings: () => void
  readonly onAccounts: () => void
  readonly onShow: (id: string) => void
  readonly onResume: (entry: HistoryEntry) => void
}

export function Home({prefs, sessions, projects, roots, history, onNew, onHistory, onSettings, onAccounts, onShow, onResume}: Props): React.JSX.Element {
  const now = useNow()
  const account = routeProfile(prefs)
  const usage = activeUsage(account)
  const available = sessions.filter(s=>s.state !== 'ended')
  const recent = history.filter(e=>!available.some(s=>conversationKey(s)===conversationKey(e)))
  const places = [...new Set([...available.map(s=>s.cwd),...recent.map(e=>e.cwd),...projects.filter(p=>p.kind==='video').map(p=>p.path)])].slice(0,4)
  return <main className="start-page" aria-label="Start">
    <div className="start-inner">
      <div className="start-brand"><img src={logo} alt="" /><h1>Mothership</h1></div>
      <h2>{available.length || recent.length ? 'Pick up where you left off' : 'Start a session'}</h2>
      <div className="start-actions">
        <button className="primary" onClick={()=>onNew()}>New session <kbd>⌘N</kbd></button>
        <button className="start-account" onClick={onAccounts} title="Manage your accounts">
          <span aria-hidden className={'provider-mark '+account.provider}/>{accountLabel(account)}
          {usage && <span>{Math.round(usage.usedPercent)}% used this week</span>}
        </button>
      </div>
      {places.length > 0 && <section className="start-projects">
        <h3>Start in a project</h3>
        <div>{places.map(folder=><button key={folder} onClick={()=>onNew(folder)} title={folder}>
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M2 5Q2 3 4 3H8L10 5H16Q18 5 18 7V14Q18 16 16 16H4Q2 16 2 14ZM2 8H18"/></svg>
          <span>{projectLabel(folder,projects,roots)}</span></button>)}</div>
      </section>}
      {roots.length===0 || projects.length===0 ? <section className="start-setup">
        <h3>{roots.length===0?'Bring your clients into view':'No client folders found'}</h3>
        <p>{roots.length===0?'Choose the folder that holds your clients. Their projects will appear in the sidebar.':'Check that your project drive is connected, or choose another folder.'}</p>
        <button onClick={onSettings}>{roots.length===0?'Choose your clients’ folder…':'Check watched folders'}</button>
      </section> : null}
      {(available.length>0 || recent.length>0) && <section className="start-recent">
        <header><h3>Recent sessions</h3><button className="link-button" onClick={onHistory}>View history</button></header>
        {[...available, ...recent].slice(0,5).map(s=>{
          const open = 'id' in s
          return <button key={conversationKey(s)} className="recent-session" onClick={()=>open?onShow(s.id):onResume(s)}>
            <span className={'provider-mark '+(s.provider??'claude')} aria-hidden/>
            <span className="recent-name"><strong>{open?sessionName(s):displayName(s)}</strong>
              <span>{projectLabel(s.cwd,projects,roots)} · {providerName(s.provider??'claude')}</span></span>
            <span>{agoText(open?s.changedAt:s.lastAt,now)}</span><strong>{open?'Open':'Resume'}</strong>
          </button>
        })}
      </section>}
    </div>
  </main>
}
