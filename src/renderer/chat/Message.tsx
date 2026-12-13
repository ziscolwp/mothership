import { memo, useEffect, useState } from 'react'
import type { ChatMessage } from '../../shared/chat'
import { providerName } from '../../shared/profiles'
import type { Provider } from '../../shared/profiles'
import { clock } from '../time'
import { openImage } from '../imageBridge'
import { blocks, spans } from './format'

function FileLink({id,path,label}:{readonly id:string;readonly path:string;readonly label:string}) {
  const [missing,setMissing] = useState(false)
  return <>
    <button className="chat-image chat-file" title={'Show in Finder · '+path}
      onClick={async()=>setMissing(!await window.api.chatFile(id,path).catch(()=>false))}>
      <svg aria-hidden viewBox="0 0 16 16"><path d="M3 1.5h6l4 4v9H3z M9 1.5v4h4"/></svg>{label}
    </button>
    {missing && <span role="alert" className="file-warning"> File unavailable in this project</span>}
  </>
}

function Inline({id, text, plain}: {readonly id:string; readonly text:string; readonly plain?:boolean}) {
  return spans(text,plain).map((part,i) => {
    switch (part.kind) {
      case 'text': return part.text
      case 'bold': return <strong key={i}>{part.text}</strong>
      case 'italic': return <em key={i}>{part.text}</em>
      case 'code': return <code key={i}>{part.text}</code>
      case 'file': return <FileLink key={part.target+i} id={id} path={part.target} label={part.text}/>
      case 'link': return (
        <a key={i} href={part.target} title={part.target} onClick={event => {
          event.preventDefault()
          window.api.openLink(part.target)
        }}>{part.text}<svg aria-hidden viewBox="0 0 16 16"><path d="M4 12L12 4M5 4H12V11"/></svg></a>
      )
      case 'image': return (
        <button key={i} className="chat-image" title={'Preview ' + part.target} onClick={() => openImage(id,part.target)}>
          <svg aria-hidden viewBox="0 0 16 16"><rect x="1" y="2" width="14" height="12" rx="2"/><path d="M1 12L5 8L8 11L11 7L15 11"/><circle cx="5" cy="5.5" r=".8"/></svg>
          {part.text}
        </button>
      )
    }
  })
}

function Copy({text}: {readonly text:string}) {
  const [status,setStatus] = useState('')
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(''), 1700)
    return () => clearTimeout(timer)
  },[status])
  return (
    <button className="copy-message" title="Copy message" aria-label={status || 'Copy message'}
      onClick={() => void navigator.clipboard.writeText(text).then(()=>setStatus('Copied'),()=>setStatus('Copy failed'))}>
      {status || <svg aria-hidden viewBox="0 0 20 20"><rect x="7" y="7" width="10" height="11" rx="2"/><path d="M4 13H3.8A1.8 1.8 0 0 1 2 11.2V4a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2"/></svg>}
    </button>
  )
}

interface Props {
  readonly id: string
  readonly provider: Provider
  readonly message: ChatMessage
}

export const Message = memo(function Message({id,provider,message}: Props) {
  const {text,role,at} = message
  const who = role === 'user' ? 'You' : providerName(provider)
  return (
    <article className={'chat-turn from-'+role} aria-label={who}>
      <header>
        {role === 'assistant' && <span className={'provider-mark '+provider} aria-hidden/>}
        <strong>{who}</strong>
        {at && <time title={new Date(at).toLocaleString()}>{clock(at)}</time>}
        <Copy text={text}/>
      </header>
      <div className="chat-prose" dir="auto">
        {role === 'user' ? <Inline id={id} text={text} plain/> : blocks(text).map((block,i)=>{
          if ('items' in block) {
            const List = block.kind==='numbers' ? 'ol' : 'ul'
            return <List key={i}>{block.items.map((line,n)=><li key={n}><Inline id={id} text={line}/></li>)}</List>
          }
          if (block.kind==='code') return <pre key={i}>{block.text}</pre>
          const Tag = block.kind==='heading' ? 'h3' : 'p'
          return <Tag key={i}><Inline id={id} text={block.text}/></Tag>
        })}
      </div>
    </article>
  )
})
