import { Fragment, useEffect, useRef, useState } from 'react'
import type { LiveSession, Step } from '../../shared/types'
import { providerName } from '../../shared/profiles'
import { chatTab } from './memory'
import type { Draft } from './memory'
import { useChatLog } from './useChat'
import { Composer } from './Composer'
import { Message } from './Message'
import { LiveWork, WorkLog } from './WorkLog'
import { Changes } from './Changes'
import logo from '../assets/logo.png'
import './chat.css'

interface Props {
  readonly session: LiveSession
  readonly steps?: readonly Step[]
  readonly project: string
  readonly onTerminal: () => void
  readonly onRestart: () => void
}

export function Chat({ session, project, steps=[], onTerminal, onRestart }: Props) {
  const {id, state, provider='claude'} = session
  const assistant = providerName(provider)
  const tab = chatTab(session)
  const [draft,setDraft] = useState(tab.draft)
  const update = (next:Draft): void => {
    tab.draft = next
    setDraft(next)
  }
  const { messages, loading, unavailable, submitted, newActivity } = useChatLog(session,steps.at(-1)?.n)
  const feed = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const layout = useRef({viewport:0,content:0})
  const [away,setAway] = useState(false)
  const working = state === 'working'
  const last = messages.at(-1)
  const active = working && (last?.role==='user' || !last?.text) ? last : undefined
  const trackScroll = (): void => {
    const el=feed.current
    if (!el) return
    follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<50
    setAway(!follow.current)
  }
  const latest = (): void => {
    const el = feed.current
    if (el) el.scrollTop = el.scrollHeight
    follow.current = true
    setAway(false)
  }
  useEffect(() => {
    const box = feed.current!
    const observer = new ResizeObserver(() => {
      layout.current = {viewport:box.clientHeight,content:box.scrollHeight}
      if (follow.current) latest()
      else trackScroll()
    })
    observer.observe(box)
    observer.observe(box.firstElementChild!)
    return () => observer.disconnect()
  },[])
  useEffect(() => { if (follow.current) latest() },[messages.at(-1)?.id,working])
  const missing = unavailable || (!working && session.reason === 'Stopped on an error')
  return (
    <section className="chat" aria-label={assistant+' chat'}>
      <div className="chat-scroll" ref={feed} role="log" aria-label="Conversation" tabIndex={0}
        onScroll={({currentTarget:box})=>{
          // Chromium can scroll before ResizeObserver runs when zoom or the window changes.
          // Only infer a reader's intent when the layout is stable.
          if (layout.current.viewport===box.clientHeight && layout.current.content===box.scrollHeight) trackScroll()
        }} onClickCapture={event=>{
          if (!(event.target as Element).closest('button[aria-expanded]')) return
          follow.current=false
          requestAnimationFrame(trackScroll)
        }}>
        <div className="chat-column">
          {loading && <p className="chat-loading">Opening your chat…</p>}
          {!loading && !messages.length && !missing && !working && !session.stale && <div className="chat-start">
            <img src={logo} alt=""/>
            <h2>What can I help with?</h2>
            <p>{assistant} can work with the files in <strong>{project}</strong>.</p>
            {!draft.text && <div>{['Summarize this folder', 'Find the latest files'].map(label=>
              <button key={label} onClick={()=>{
                update({...draft,text:label})
                feed.current?.closest('.chat')?.querySelector('textarea')?.focus()
              }}>{label}</button>
            )}</div>}
          </div>}
          {messages.map(message=>{
            const work = message!==active ? message.work : undefined
            return <Fragment key={message.id}>
              {work && message.role==='assistant' && <WorkLog work={work}/>}
              {message.text && <Message id={id} provider={provider} message={message}/>}
              {work && message.role==='user' && <WorkLog work={work}/>}
              {!!work?.files.length && <Changes files={work.files} partial={work.filesTruncated}/>}
            </Fragment>
          })}
          {working && <LiveWork session={session} work={active?.work} steps={steps} newActivity={newActivity}/>}
          {!!active?.work?.files.length && <Changes files={active.work.files} partial={active.work.filesTruncated} live/>}
          {missing && <div className="chat-warning">
            {session.reason==='Stopped on an error' ? assistant+' stopped before finishing.' : 'Some messages aren’t available in Chat.'}
            <button onClick={onTerminal}>View in Terminal</button>
          </div>}
        </div>
      </div>
      {away && <div className="jump-latest"><button onClick={latest}>↓ Latest message</button></div>}
      {session.stale ? <div className="chat-resume">
        <span>{working ? 'This session is still running in the previous version.' : 'Restart this session once to send messages in Chat.'}</span>
        <button onClick={onTerminal}>Use Terminal</button>
        {!working && <button className="primary" onClick={onRestart}>Restart to update</button>}
      </div> : <Composer session={session} draft={draft} update={update} onSubmit={text=>{latest();submitted(text)}} onTerminal={onTerminal}/>}
    </section>
  )
}
