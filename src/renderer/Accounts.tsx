import { useCallback, useEffect, useRef, useState } from 'react'
import { canBackUp, providerName, PROVIDERS, routeProfile } from '../shared/profiles'
import type { Preferences, Profile, Provider } from '../shared/profiles'
import type { LiveSession } from '../shared/types'
import { AccountList, accountLabel, sessionAccount, signedCount } from './AccountList'
import { SignIn } from './SignIn'
import { useNow } from './parts'
import { agoText } from './time'
import './accounts.css'

export { accountLabel }

export function AssistantPicker({ prefs, value, onChange }: {
  readonly prefs: Preferences
  readonly value: string
  readonly onChange: (id: string) => void
}): React.JSX.Element {
  const pick = routeProfile(prefs, value)
  const accounts = prefs.profiles.filter(p => p.provider === pick.provider)
  return <div className="assistant-picker">
    <div className="assistant-buttons" role="group" aria-label="Assistant">
      {PROVIDERS.map(provider =>
        <button type="button" key={provider} aria-pressed={pick.provider === provider}
          onClick={() => onChange(provider === pick.provider ? pick.id : prefs.profiles.find(p => p.id === prefs.defaultId && p.provider === provider)?.id ?? provider)}>
          <span aria-hidden className={'provider-mark ' + provider} />{providerName(provider)}
        </button>)}
    </div>
    {accounts.length > 1 ? <select value={pick.id} aria-label="Account" title={accountLabel(pick)} onChange={e=>onChange(e.target.value)}>
      {accounts.map(p=><option key={p.id} value={p.id}>{p.label}{p.status?.email && ' · '+p.status.email}{p.status?.state==='signed-out' && ' · Signed out'}</option>)}
    </select> : pick.status?.email && <span className="picker-email">{pick.status.email}</span>}
  </div>
}

interface Props {
  readonly prefs: Preferences
  readonly sessions: readonly LiveSession[]
  readonly current?: LiveSession
  readonly onClose: () => void
}

export function Accounts({prefs, sessions, current, onClose}: Props): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  useNow()
  const now = Date.now()
  const [primary, setPrimary] = useState(prefs.defaultId)
  const [backup, setBackup] = useState(prefs.fallbackId ?? '')
  const [allowUnreported, setAllowUnreported] = useState(prefs.allowUnreportedBackup === true)
  const [threshold, setThreshold] = useState(String(prefs.threshold))
  const [problem, setProblem] = useState('')
  const [adding, setAdding] = useState(false)
  const [label, setLabel] = useState('')
  const [provider, setProvider] = useState<Provider>('claude')
  const [login, setLogin] = useState<Profile>()
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const selected = prefs.profiles.find(p => p.id === primary) ?? routeProfile(prefs,prefs.defaultId)
  const backups = prefs.profiles.filter(p => canBackUp(selected,p))
  const backupId = backups.some(p=>p.id===backup) ? backup : ''
  const next = routeProfile({...prefs,defaultId:selected.id,fallbackId:backupId||null,threshold:Number(threshold),allowUnreportedBackup:allowUnreported})
  const open = sessions.filter(sessionAccount).length
  const active = prefs.profiles.find(p=>p.id===sessionAccount(current))
  const last = Math.max(0,...prefs.profiles.map(p=>p.status?.checkedAt ?? 0))
  const refresh = useCallback(async (force=false): Promise<void> => {
    setRefreshing(true)
    try {
      const result = await window.api.refreshAccounts(force)
      if (!result.ok) setProblem(result.error)
    } catch {
      setProblem('Could not check accounts. Try refreshing again.')
    } finally { setRefreshing(false) }
  },[])
  useEffect(() => {
    dialog.current?.showModal()
    void refresh()
  }, [refresh])
  const choose = (id: string): void => {
    setPrimary(id)
    setBackup('')
    setAllowUnreported(false)
    setProblem('')
  }
  const save = async (): Promise<void> => {
    setBusy(true)
    const r = await window.api.configure({defaultId:selected.id,fallbackId:backupId || null,threshold:Number(threshold),allowUnreportedBackup:allowUnreported})
    setBusy(false)
    if (r.ok) onClose()
    else setProblem(r.error)
  }
  const addingFor = (choice:Provider): void => {
    setProblem('')
    setProvider(choice)
    setLabel('')
    setAdding(true)
  }
  const add = async (): Promise<void> => {
    setBusy(true)
    const r = await window.api.addAccount(provider,label)
    setBusy(false)
    if (!r.ok) return setProblem(r.error)
    setProblem('')
    setLabel('')
    setAdding(false)
    setLogin(r.value)
  }
  const remove = async (p:Profile): Promise<void> => {
    if (!window.confirm('Remove “' + accountLabel(p) + '” from Mothership? Its login and conversations stay on this Mac. Adding a new account creates a separate login.')) return
    const r = await window.api.removeAccount(p.id)
    if (!r.ok) return setProblem(r.error)
    if (p.id === primary) choose(p.provider)
    if (p.id === backup) { setBackup(''); setAllowUnreported(false) }
  }
  return (
    <dialog ref={dialog} aria-label="Accounts" className={'dialog accounts'+(login||adding?' account-setup':' account-dashboard')} onClose={onClose}>
      {login ? <SignIn profile={login} onDone={() => {
        setLogin(undefined)
        void refresh()
      }}/> : adding ? <form onSubmit={e=>{e.preventDefault();if(!busy && label.trim()) void add()}}>
        <h2>Add account</h2>
        <p>Give this login a name you’ll recognize. Your assistant will open its own sign-in screen.</p>
        <label className="account-field">Assistant
          <select value={provider} onChange={e=>setProvider(e.target.value as Provider)}>
            {PROVIDERS.map(p=><option key={p} value={p}>{providerName(p)}</option>)}
          </select>
        </label>
        <label className="account-field">Account name
          <input value={label} maxLength={48} placeholder="Work or Personal" onChange={e=>setLabel(e.target.value)} autoFocus />
        </label>
        <p className="muted">Each added account has its own history and settings. Your main login stays as it is.</p>
        {problem && <p role="alert" className="error">{problem}</p>}
        <div className="dialog-actions"><span className="spacer"/><button type="button" onClick={()=>{ setAdding(false); setProblem('') }}>Back</button>
          <button className="primary" disabled={busy || !label.trim()}>Add &amp; sign in</button>
        </div>
      </form> : <>
        <header className="account-heading">
          <div>
            <h2>Accounts</h2>
            <div role="status" className="account-summary">
              <span>{signedCount(prefs.profiles)} signed in</span>
              <span>{open} open {open===1?'session':'sessions'}</span>
              <span>{refreshing ? 'Checking…' : last ? 'Checked '+agoText(last,now) : 'Not checked yet'}</span>
            </div>
          </div>
          <button className="refresh-accounts" disabled={refreshing} onClick={()=>{setProblem('');void refresh(true)}}>
            <svg aria-hidden width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 6a6 6 0 1 0-.4 5M14 2v4h-4"/></svg>
            {refreshing?'Checking…':'Refresh'}
          </button>
          <button onClick={()=>addingFor(selected.provider)}><span aria-hidden>+</span> Add account</button>
        </header>
        <div className="accounts-scroll">
          <AccountList profiles={prefs.profiles} sessions={sessions} current={current} primary={selected.id} backup={backupId}
            threshold={Number(threshold)} now={now} onAdd={addingFor} onSelect={choose} onLogin={p=>{setProblem('');setLogin(p)}} onRemove={p=>void remove(p)}/>
          <section className="account-rules" aria-label="New sessions">
            <h3>New sessions</h3>
            <div className="account-fields">
              <label>Default account
                <select value={selected.id} title={accountLabel(selected)} onChange={e=>choose(e.target.value)}>
                  {prefs.profiles.map(p=><option key={p.id} value={p.id}>{accountLabel(p)}</option>)}
                </select>
              </label>
              <label htmlFor="budget">Weekly threshold
                <span className="threshold-input">
                  <input id="budget" type="number" min="1" max="100" value={threshold} onChange={e=>setThreshold(e.target.value)}/>
                  <span aria-hidden>%</span>
                </span>
              </label>
              <label>At the threshold
                <select value={backupId} onChange={e=>{setBackup(e.target.value);setAllowUnreported(false)}}>
                  <option value="">Warn me only</option>
                  {backups.map(p=><option key={p.id} value={p.id}>Use {accountLabel(p)}</option>)}
                </select>
              </label>
            </div>
            {backupId && <>
              <label className="backup-option">
                <input type="checkbox" checked={allowUnreported} onChange={e=>setAllowUnreported(e.target.checked)}/>
                Use the backup even when its usage is unavailable
              </label>
              <p className="account-help">
                {allowUnreported ? 'The default needs a report from the past 30 minutes. A backup already at the threshold stays paused until reset.'
                  : 'Both accounts need reports from the past 30 minutes. The backup must be below the threshold.'}
                {backups.find(p=>p.id===backupId)?.provider===selected.provider && ' Set the threshold below 100% to switch before the weekly limit.'}
              </p>
            </>}
          </section>
        </div>
        {problem && <p role="alert" className="error">{problem}</p>}
        <footer className="dialog-actions">
          <div className="session-logins">
            {active && <div className="current-login" title={accountLabel(active)}>
              <span>Current session</span><strong>{accountLabel(active)}</strong>
            </div>}
            <div className="next-login" title={accountLabel(next)}>
              <span>Next session</span><strong>{accountLabel(next)}</strong>
            </div>
          </div>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy} onClick={()=>void save()}>Save</button>
        </footer>
      </>}
    </dialog>
  )
}
