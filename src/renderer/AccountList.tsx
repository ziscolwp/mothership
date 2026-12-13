import type { LiveSession } from '../shared/types'
import type { AccountStatus, Profile, Provider, Usage } from '../shared/profiles'
import { activeUsage, loginKey, providerName, PROVIDERS } from '../shared/profiles'
import { agoText } from './time'

export function accountLabel(profile: Profile): string {
  const parts = [providerName(profile.provider)]
  if (!profile.builtin) parts.push(profile.label)
  if (profile.status?.email) parts.push(profile.status.email)
  return parts.join(' · ')
}

export function sessionAccount(s?: LiveSession): string | undefined {
  if (!s || s.state === 'ended' || s.state === 'shell') return
  return s.profileId ?? s.provider ?? 'claude'
}

export const signedCount = (list: readonly Profile[]): number =>
  new Set(list.filter(p => p.status?.state === 'signed-in').map(loginKey)).size

const statusLabel: Record<AccountStatus['state'],string> = {
  'signed-in':'Signed in', 'signed-out':'Signed out', unknown:'Login unverified', missing:'App not installed'
}

function resetLabel(at: number): string {
  return new Date(at*1000).toLocaleString(undefined,{weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
}

function Meter({label, profile, sample, now, threshold}: {
  readonly label: 'Weekly' | '5-hour'
  readonly profile: Profile
  readonly sample: Usage
  readonly now: number
  readonly threshold: number
}): React.JSX.Element {
  const percent = Math.round(sample.usedPercent*10)/10
  const old = !activeUsage({usage:sample},now) || (profile.status?.checkedAt ?? 0) > sample.observedAt
  return <div className="account-meter" data-high={sample.usedPercent>=threshold} data-old={old}
    title={'Reported '+agoText(sample.observedAt,now)+' · Resets '+resetLabel(sample.resetsAt)}>
    <div><span>{label}</span><strong>{percent}% used</strong></div>
    <progress value={sample.usedPercent} max={100} aria-label={label+' usage for '+accountLabel(profile)}/>
    <small>{old ? 'Last report '+agoText(sample.observedAt,now)+' · ' : ''}Resets {resetLabel(sample.resetsAt)}</small>
  </div>
}

function UsageDetails({profile:p, now, threshold}: {
  readonly profile: Profile
  readonly now: number
  readonly threshold: number
}): React.JSX.Element {
  const week = p.usage && p.usage.resetsAt*1000 > now ? p.usage : undefined
  const short = p.status?.fiveHour
  const props = {profile:p,now,threshold}
  const state = p.status?.state
  function hint(): string {
    if (state==='signed-out') return 'Sign in to check usage.'
    if (state==='missing') return 'Install '+providerName(p.provider)+' to connect.'
    if (state==='unknown' && p.provider==='grok') return 'Run /usage in Grok to check your limit.'
    if (state==='unknown') return 'Check '+providerName(p.provider)+' and refresh.'
    if (state!=='signed-in') return ''
    if (p.status?.plan==='API key') return 'No subscription limit for API keys.'
    if (p.provider==='claude') return 'Weekly usage may appear after your next reply.'
    return 'No weekly limit reported. Try refreshing.'
  }
  return <div className="account-usage">
    {week ? <Meter label="Weekly" sample={week} {...props}/> : <span className="account-hint">{hint()}</span>}
    {short && short.resetsAt*1000>now && <Meter label="5-hour" sample={short} {...props}/>}
  </div>
}

interface Props {
  readonly profiles: readonly Profile[]
  readonly sessions: readonly LiveSession[]
  readonly current?: LiveSession
  readonly primary: string
  readonly backup: string
  readonly threshold: number
  readonly now: number
  readonly onAdd: (provider: Provider) => void
  readonly onSelect: (id: string) => void
  readonly onLogin: (p: Profile) => void
  readonly onRemove: (p: Profile) => void
}

function AccountRow({profile:p, ...props}: Props & {readonly profile:Profile}): React.JSX.Element {
  const {sessions,current,primary,backup,threshold,now,onSelect,onLogin,onRemove} = props
  const selected = sessionAccount(current)===p.id
  const open = sessions.filter(s=>sessionAccount(s)===p.id).length
  const busy = sessions.some(s=>s.state!=='ended' && (s.profileId??s.provider??'claude')===p.id)
  const status = p.status
  const signed = status?.state==='signed-in'
  const disabled = busy ? 'Close the tabs using this account first.' : undefined
  const name = status?.email ?? p.label
  const first = status?.email && props.profiles.find(other=>loginKey(p)===loginKey(other))
  return <div className="account-row" data-current={selected} role="group" aria-label={name}>
    <div className="account-name">
      <div className="account-title">
        <strong title={name}>{name}</strong>
        {selected && <span className="account-tag current">This session</span>}
        {primary===p.id && <span className="account-tag">Default</span>}
        {backup===p.id && <span className="account-tag">{p.backupPaused ? 'Backup paused':'Backup'}</span>}
      </div>
      <div className="account-meta">
        <span className="login-state" data-state={status?.state}>{status ? statusLabel[status.state] : 'Checking…'}</span>
        {status?.email && <span title={p.label}>{p.label}</span>}
        {status?.plan && <span>{status.plan}</span>}
        {first && first.id!==p.id && <span>Same email as {first.label}</span>}
        {open>0 && <span>{open} open {open===1?'session':'sessions'}</span>}
      </div>
    </div>
    <UsageDetails profile={p} now={now} threshold={threshold}/>
    <div className="account-actions">
      {signed && primary!==p.id && <button onClick={()=>onSelect(p.id)}>Set default</button>}
      {!signed && status && status.state!=='missing' &&
        <button disabled={busy} title={disabled} onClick={()=>onLogin(p)}>Sign in</button>}
      {(signed || !p.builtin) && <details className="more-tools"
        onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}
        onKeyDown={e=>{
          if (e.key==='Escape' && e.currentTarget.open) {
            e.preventDefault()
            e.currentTarget.open=false
            e.currentTarget.querySelector('summary')?.focus()
          }
        }}>
        <summary aria-label={'Manage '+name} title={disabled ?? 'Manage account'}>•••</summary>
        <div>
          {signed && <button disabled={busy} title={disabled} onClick={()=>onLogin(p)}>Sign in again</button>}
          {!p.builtin && <button className="danger" disabled={busy} title={disabled} onClick={()=>onRemove(p)}>Remove</button>}
          {busy && <small>{disabled}</small>}
        </div>
      </details>}
    </div>
  </div>
}

export function AccountList(props: Props): React.JSX.Element {
  return <div className="account-list">
    {PROVIDERS.map(provider=>{
      const group = props.profiles.filter(p=>p.provider===provider)
      const name = providerName(provider)
      return <section key={provider} className="account-group" aria-label={name+' accounts'}>
        <header>
          <span aria-hidden className={'provider-mark '+provider}/>
          <h3>{name}</h3>
          {group.length>1 && <span className="group-count">{signedCount(group)} signed in · {group.length} profiles</span>}
          <button className="link-button" onClick={()=>props.onAdd(provider)}><span aria-hidden>+</span> Add {name}</button>
        </header>
        {group.map(p=><AccountRow key={p.id} {...props} profile={p}/>)}
      </section>
    })}
  </div>
}
