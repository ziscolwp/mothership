import { useEffect, useState } from 'react'
import type { ChatStep, ChatWork } from '../../shared/chat'
import { providerName } from '../../shared/profiles'
import type { LiveSession, Step } from '../../shared/types'
import { clock } from '../time'
import { Message } from './Message'
import './work.css'

const icons = {
  read:'M3 2.5h6l4 4v7H3z M9 2.5v4h4 M6 10h4',
  command:'M2 4l4 4-4 4 M8 12h6',
  edit:'M3 10.5l8.5-8.5 2.5 2.5L5.5 13H3z M10 3.5L12.5 6',
  search:'M11 11l3 3 M12 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  image:'M2 2.5h12v11H2z M2 11l4-4 4 4 2-2 2 2 M10 5h.2',
  agent:'M8 14a3 3 0 0 0-6 0 M5 7a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5 M10 3a2.5 2.5 0 0 1 0 5 M11 11q3 0 3 3',
  tool:'M6 3H3v3m7-3h3v3M3 10v3h3m4 0h3v-3 M6.5 8h3',
  note:'M2 3h12v8H7l-4 3v-3H2z',
  chevron:'M6 3.5L10.5 8 6 12.5',
  time:'M8 4.5v4l2.5 1.5 M14 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0'
}
export function Glyph({name}:{readonly name:keyof typeof icons}) {
  return <svg aria-hidden viewBox="0 0 16 16" className={'work-icon '+name}><path d={icons[name]}/></svg>
}

const count = (n:number) => n+' step'+(n===1?'':'s')
function elapsed(ms:number): string {
  const s = Math.max(0,Math.floor(ms/1000))
  if (s<60) return s+'s'
  const minutes = Math.floor(s/60)
  return (minutes>=60 ? Math.floor(minutes/60)+'h ' : '') + minutes%60+'m '+String(s%60).padStart(2,'0')+'s'
}

function Timer({start}:{readonly start:number}) {
  const [now,setNow] = useState(Date.now)
  useEffect(()=>{
    const timer = setInterval(()=>setNow(Date.now()),1000)
    return ()=>clearInterval(timer)
  },[])
  return <span className="live-time" aria-live="off">{elapsed(now-start)}</span>
}

const verbs = {
  read:['Read','Reading','Read'],command:['Ran','Running','Run'],search:['Searched','Searching','Search'],
  edit:['Edited','Editing','Edit'],image:['Viewed','Viewing','View'],tool:['Used','Using','Use']
}
function describe(step:ChatStep,live=false): string {
  if (step.kind==='note' || step.kind==='agent') return step.text
  if (step.status==='failed' || step.status==='declined' || (!live && step.status==='running') ||
      (step.kind==='edit' && !step.status)) return verbs[step.kind][2]+' '+step.text
  return verbs[step.kind][live && step.status==='running' ? 1 : 0]+' '+step.text
}

type DisplayStep = ChatStep & {readonly liveLabel?:boolean}
function Steps({items,clipped,live=false}:{readonly items:readonly DisplayStep[];readonly clipped?:boolean;readonly live?:boolean}) {
  return (
    <ol className="work-steps">
      {clipped && <li className="work-limit">Showing recent steps</li>}
      {items.map((step,i)=>{
        const failed = step.status==='failed' || step.status==='declined'
        return <li className={'work-line '+step.kind} key={i}>
          <Glyph name={step.kind}/>
          <span>{step.liveLabel ? step.text : describe(step,live)}{failed && <strong> · {step.status}</strong>}</span>
          {step.at && <time>{clock(step.at)}</time>}
        </li>
      })}
    </ol>
  )
}

export function WorkLog({work}:{readonly work:ChatWork}) {
  const [open,setOpen] = useState(false)
  const {durationMs,steps,truncated} = work
  const title=durationMs ? 'Worked for '+elapsed(durationMs) : truncated ? 'Recent steps' : 'Work details'
  if (!steps.length) return durationMs ? <div className="work-duration"><Glyph name="time"/>{title}</div> : null
  return (
    <div className="work-log">
      <button className="work-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>
        <Glyph name="time"/>{title}<span className="step-count">{count(steps.length)}{truncated?' shown':''}</span><Glyph name="chevron"/>
      </button>
      {open && <Steps items={steps} clipped={truncated}/>}
    </div>
  )
}

// Activity arrives before the durable conversation. Treat it as a live fallback, never as
// historical evidence of an edit. Avoid repeating command arguments or untrusted tool output.
function fallback(label:string,at?:number):DisplayStep {
  const step = (kind:ChatStep['kind'],text:string):DisplayStep=>({kind,text,at,liveLabel:true})
  if (/^Running\b/.test(label)) return step('command','Running a command')
  if (/^(Reading|Editing|Writing) [^/\\\x00-\x1f]{1,140}$/.test(label) &&
      !/ \.|https?:|password|secret|credential|token|\.(pem|key|pfx|p12|cert)$/i.test(label)) {
    return step(label.startsWith('Reading ') ? 'read' : 'edit',label)
  }
  if (/^Agent:/.test(label)) return step('agent','Working with a subagent')
  if (/^Searching/.test(label)) return step('search','Searching')
  return step('tool','Using a tool')
}

interface LiveProps {
  readonly session: LiveSession
  readonly work?: ChatWork
  readonly steps: readonly Step[]
  readonly newActivity: boolean
}
export function LiveWork({session,work,steps,newActivity}:LiveProps) {
  const [open,setOpen] = useState(false)
  const provider = session.provider ?? 'claude'
  const items = work?.steps ?? []
  const recent = steps.filter(step=>step.at>=session.changedAt)
  const last = items.at(-1)
  const running = items.findLast(item=>item.status==='running' && item.kind!=='note')
  const known = items.filter(step=>step!==running)
  const active = recent.at(-1)?.label ?? session.activity
  const hostAhead = newActivity && recent.length>0
  const isWaiting = session.wait === 'background'
  const status = isWaiting ? session.reason || 'Work is continuing in the background'
    : running ? describe(running,true)
    : active && (!last || hostAhead) ? fallback(active).text
    : items.length ? 'Thinking…' : providerName(provider)+' is working…'
  const history = items.length ? known : recent.slice(0,-1).map(step=>fallback(step.label,step.at))
  const note = history.findLastIndex(item=>item.kind==='note')
  const latest = history[note]
  const visible = history.slice(Math.max(note+1,history.length-3))
  const hidden = history.length - visible.length - (latest?1:0)
  return (
    <div className="live-work">
      {latest && !open && <Message id={session.id} provider={provider}
        message={{id:'progress',role:'assistant',text:latest.text,at:latest.at}}/>}
      {(hidden>0 || open || work?.truncated) && <button className="work-toggle" aria-expanded={open} onClick={()=>setOpen(!open)}>
        <Glyph name="time"/>{open?'Show latest steps':'Show '+(work?.truncated?'recent ':'all ')+count(history.length)}<Glyph name="chevron"/>
      </button>}
      {(open || visible.length>0) && <Steps items={open?history:visible} clipped={open && work?.truncated} live/>}
      <div className="reply-progress">
        <span aria-hidden><i/><i/><i/></span>
        <div role="status">{status}</div>
        {Number.isFinite(session.changedAt) && <Timer start={session.changedAt}/>}
      </div>
    </div>
  )
}
