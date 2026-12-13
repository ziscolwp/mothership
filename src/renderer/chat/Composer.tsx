import { useRef, useState } from 'react'
import { providerName } from '../../shared/profiles'
import type { LiveSession } from '../../shared/types'
import { messageProblem } from '../../shared/chatInput'
import { imageName } from '../imageBridge'
import { escapePath } from '../paste'
import { promptReady, promptVersion } from '../terminals'
import type { Draft } from './memory'
import { blank } from './memory'

interface Props {
  readonly session: LiveSession
  readonly draft: Draft
  readonly update: (draft:Draft) => void
  readonly onSubmit: (text:string) => void
  readonly onTerminal: () => void
}

export function Composer({ session, draft, update, onSubmit, onTerminal }: Props) {
  const { id, claudeId, provider = 'claude' } = session
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const working = session.state === 'working'
  const { text, files } = draft
  const message = [...files.map(escapePath), text.trim()].filter(Boolean).join(' ')
  const focus = (): void => field.current?.focus()
  const attach = (incoming: FileList): void => {
    const paths = Array.from(incoming, file => window.api.pathForFile(file))
    if (paths.some(p => !p)) {
      setError('For a screenshot on the clipboard, open Terminal and paste it there, or attach a saved image.')
    } else if (paths.some(p => /[\x00-\x1f]/.test(p)) || paths.length + files.length > 12) {
      setError('Attach up to 12 files with ordinary file names.')
    } else {
      update({...draft,files:[...new Set([...files,...paths])]})
      setError('')
    }
    focus()
  }

  const send = async (stop = false): Promise<void> => {
    if (sending || working !== stop || (!stop && !message)) return
    if (!stop) {
      const problem = messageProblem(message)
      if (problem) return setError(problem)
      if (!promptReady(id,provider)) return setError('The assistant needs attention. Check Terminal before sending.')
    }
    setSending(true)
    setError('')
    const ok = await window.api.chatInput(id,claudeId,stop ? null : message,promptVersion(id)).catch(()=>false)
    setSending(false)
    if (!ok) return setError('The screen changed. Your draft is safe. Try again when the assistant is ready.')
    if (!stop) {
      update(blank)
      onSubmit(message)
    }
    focus()
  }

  return (
    <div className="message-dock" onDragOver={event=>event.preventDefault()}
      onDrop={event=>{event.preventDefault(); if(event.dataTransfer.files.length) attach(event.dataTransfer.files)}}>
      {error && <div role="alert" className="chat-warning">{error} <button onClick={onTerminal}>Open Terminal</button></div>}
      <div className="composer" onClick={e=>{if(e.target===e.currentTarget) focus()}}>
        {!!files.length && <div className="draft-files">{files.map(path=>
          <button key={path} aria-label={'Remove '+imageName(path)} title={path} onClick={()=>{
            update({...draft,files:files.filter(file=>file!==path)})
            focus()
          }}><span>{imageName(path)}</span> ×</button>
        )}</div>}
        <textarea ref={field} autoFocus rows={1} readOnly={sending} aria-label={'Message '+providerName(provider)}
          placeholder={working ? 'Write your next message…' : 'Message '+providerName(provider)+'…'}
          value={text} onChange={e=>{update({...draft,text:e.target.value});setError('')}}
          onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();attach(e.clipboardData.files)}}}
          onKeyDown={e=>{
            if(e.key!=='Enter' || e.nativeEvent.isComposing || e.shiftKey || e.altKey) return
            e.preventDefault()
            if(e.metaKey) {
              const el=e.currentTarget
              const position=el.selectionStart+1
              update({...draft,text:text.slice(0,el.selectionStart)+'\n'+text.slice(el.selectionEnd)})
              requestAnimationFrame(()=>el.setSelectionRange(position,position))
            } else if(!e.repeat && !working) void send()
          }}/>
        <div className="composer-tools">
          <input hidden ref={picker} type="file" multiple onChange={e=>{
            if(e.target.files?.length) attach(e.target.files)
            e.target.value=''
          }}/>
          <button className="attach-files" title="Attach files or drag them here" aria-label="Attach files" onClick={()=>picker.current?.click()}>
            <svg aria-hidden viewBox="0 0 20 20"><path d="M8 11.5L13.5 6a2 2 0 0 1 2.8 2.8l-7.2 7.1a4.2 4.2 0 0 1-6-6l7.1-7a5.2 5.2 0 0 1 7.5 7.3l-6.6 6.6"/></svg>
            Attach
          </button>
          <span className="newline-hint">Shift + Enter for a new line</span>
          {working
            ? <button className="chat-action stop" disabled={sending || session.wait==='background'} onClick={()=>void send(true)}>
                <svg aria-hidden viewBox="0 0 16 16"><rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor"/></svg> Stop
              </button>
            : <button className="chat-action primary" disabled={!message || sending} onClick={()=>void send()}>
                Send <svg aria-hidden viewBox="0 0 16 16"><path d="M8 13V3m-5 5 5-5 5 5"/></svg>
              </button>}
        </div>
      </div>
    </div>
  )
}
