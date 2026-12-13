import { useState } from 'react'
import type { ChatChange } from '../../shared/chat'
import { Glyph } from './WorkLog'

function Counts({files}:{readonly files:readonly ChatChange[]}) {
  if (files.some(f=>f.added===undefined || f.removed===undefined)) return null
  const plus = files.reduce((sum,f)=>sum+(f.added??0),0)
  const minus = files.reduce((sum,f)=>sum+(f.removed??0),0)
  return <span className="change-count" aria-label={plus+' lines added, '+minus+' removed'}>
    <span>+{plus.toLocaleString()}</span> <span>−{minus.toLocaleString()}</span>
  </span>
}

function Preview({file}:{readonly file:ChatChange}) {
  return <div className="change-preview">
    <div>{file.path}</div>
    {file.preview ? <pre>{file.preview.split('\n').map((line,i)=>
      <span key={i} className={line.startsWith('+')?'added':line.startsWith('-')?'removed':''}>{line}{'\n'}</span>)}</pre>
      : <p>Line details weren’t available for this edit.</p>}
    {file.preview && file.clipped && <p>Partial preview</p>}
  </div>
}

interface Props {
  readonly files:readonly ChatChange[]
  readonly live?:boolean
  readonly partial?:boolean
}
export function Changes({files,live=false,partial}:Props) {
  const [inspect,setInspect] = useState(false)
  const title = 'Edited '+files.length+(partial?'+ files':files.length===1?' file':' files')
  const list = <FileList files={files} title={title} partial={partial}/>
  if (!live) return list
  return <div className="live-review">
    <button className="work-toggle live-files" aria-expanded={inspect} onClick={()=>setInspect(!inspect)}>
      <Glyph name="edit"/>{title}{!partial && <Counts files={files}/>}<Glyph name="chevron"/>
    </button>
    {inspect && list}
  </div>
}

function FileList({files,title,partial}:Props & {readonly title:string}) {
  const [more,setMore] = useState(false)
  const [opened,setOpened] = useState<readonly string[]>([])
  const all = files.every(f=>opened.includes(f.path))
  const show = more ? files : files.slice(0,3)
  return (
    <section className="change-list" aria-label="File changes">
      <div className="change-head">
        <Glyph name="edit"/>
        <div>{title} {!partial && <Counts files={files}/>}</div>
        <button className="change-all" aria-expanded={all} onClick={()=>{
          setOpened(all ? [] : files.map(f=>f.path))
          if (!all) setMore(true)
        }}>{all?'Hide changes':'View changes'}</button>
      </div>
      {show.map(file=>{
        const {path,operation} = file
        const open = opened.includes(path)
        const slash = path.lastIndexOf('/')+1
        return <div key={path} className="change-file">
          <button title={path} aria-expanded={open} onClick={()=>setOpened(open?opened.filter(p=>p!==path):[...opened,path])}>
            <Glyph name="chevron"/>
            <span className="change-name"><span>{path.slice(0,slash)}</span>{path.slice(slash)}</span>
            {operation!=='update' && <span className={'change-kind '+operation}>{operation==='add'?'Added':'Deleted'}</span>}
            <Counts files={[file]}/>
          </button>
          {open && <Preview file={file}/>}
        </div>
      })}
      {files.length>3 && <button className="more-files" aria-expanded={more} onClick={()=>{
        if (more) setOpened(opened.filter(p=>files.slice(0,3).some(f=>f.path===p)))
        setMore(!more)
      }}>{more?'Show fewer files':'Show '+(files.length-3)+' more '+(files.length===4?'file':'files')}<Glyph name="chevron"/></button>}
    </section>
  )
}
