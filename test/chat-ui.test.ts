// @vitest-environment happy-dom
/// <reference lib="dom" />
import { act, createElement } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveSession, Step } from '../src/shared/types'
import { forgetChat } from '../src/renderer/chat/memory'
import { listenForImage } from '../src/renderer/imageBridge'

const { Chat } = await vi.importActual<{ Chat:ComponentType<typeof props> }>('../src/renderer/chat/Chat')
const session = {id:'a',claudeId:'thread',provider:'codex',state:'ready',wait:null} as LiveSession
const props = { session, steps:[] as Step[], project:'Sample', onTerminal:vi.fn(), onRestart:vi.fn() }
const api={chatFile:vi.fn(),chatHistory:vi.fn(),chatInput:vi.fn(),openLink:vi.fn(),pathForFile:vi.fn()}
let root: ReturnType<typeof createRoot>
const query=(selector:string)=>document.querySelector<HTMLElement>(selector)!
const field=()=>document.querySelector('textarea')!
const click=async(selector:string)=>act(async()=>query(selector).click())
const show=async(changes:Partial<LiveSession>={})=>{
  await act(async()=>root.render(createElement(Chat,{...props,session:{...session,...changes}})))
  await act(async()=>{await vi.advanceTimersByTimeAsync(5)})
}
const type=async(text:string)=>act(async()=>{
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field(),text)
  field().dispatchEvent(new Event('input',{bubbles:true}))
})
beforeEach(()=>{
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('api',api)
  api.chatHistory.mockResolvedValue([])
  document.body.innerHTML='<main></main>'
  root=createRoot(query('main'))
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  forgetChat(session.id)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('starts with editable suggestions and does not send a draft if the terminal is absent',async()=>{
  await show()
  expect(query('.chat-start').textContent).toContain('Sample')
  await click('.chat-start button')
  expect(field().value).toBe('Summarize this folder')
  expect(query('.chat-start button')).toBeNull()
  expect(document.activeElement).toBe(field())
  await click('.chat-action')
  expect(query('[role=alert]').textContent).toContain('Terminal')
  expect(field().value).toBe('Summarize this folder')
  await type('/resume')
  await click('.chat-action')
  expect(query('[role=alert]').textContent).toContain('commands')
  await click('[role=alert] button')
  expect(props.onTerminal).toHaveBeenCalledOnce()
  expect(api.chatInput).not.toHaveBeenCalled()
})

it('displays formatted answers, uses the existing viewer, and never inserts HTML',async()=>{
  const image=vi.fn()
  const off=listenForImage('a',image)
  const text=['## Changes','**Cut** *here*','- one','- two','1. Hello','~~~','<img src="bad" />','~~~',
    '[review](https://example.com) [frame](image.png)'].join('\n')
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Hello'},{id:'2',role:'assistant',text,at:1000}])
  await show()
  expect(query('h3').textContent).toBe('Changes')
  expect(query('time')).toBeTruthy()
  expect(query('ul li').textContent).toBe('one')
  expect(query('em').textContent).toBe('here')
  expect(query('ol li').textContent).toBe('Hello')
  expect(query('pre').textContent).toContain('<img')
  expect(query('img')).toBeNull()
  await click('a')
  expect(api.openLink).toHaveBeenCalledWith('https://example.com')
  await click('.chat-image')
  expect(image).toHaveBeenCalledWith({paths:['image.png'],index:0})
  off()
  const copy=vi.spyOn(navigator.clipboard,'writeText').mockResolvedValue()
  await click('.from-assistant .copy-message')
  expect(copy).toHaveBeenCalledWith(text)
  await act(async()=>{await vi.advanceTimersByTimeAsync(1800)})
  expect(query('.from-assistant .copy-message').title).toBe('Copy message')
  copy.mockRestore()
})

it('keeps older sessions readable, prevents restarting work, and lets an idle user update',async()=>{
  api.chatHistory.mockResolvedValue([{id:'1',role:'assistant',text:'Here is the edit'}])
  await show({stale:true,state:'working'})
  expect(query('.reply-progress').textContent).toContain('working')
  expect(field()).toBeNull()
  expect(query('.chat-resume .primary')).toBeNull()
  await click('.chat-resume button')
  expect(props.onTerminal).toHaveBeenCalledOnce()
  await show({stale:true})
  expect(query('article').textContent).toContain('Here is the edit')
  await click('.chat-resume .primary')
  expect(props.onRestart).toHaveBeenCalledOnce()
})
it('offers a way back to the native view when history is unavailable and recovers on retry',async()=>{
  api.chatHistory.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([{id:'ok',role:'assistant',text:'Back'}])
  await show()
  expect(query('.chat-warning').textContent).toContain('Terminal')
  await click('.chat-warning button')
  expect(props.onTerminal).toHaveBeenCalledOnce()
  await act(async()=>{await vi.advanceTimersByTimeAsync(410)})
  expect(query('article').textContent).toContain('Back')
})
it('shows activity without submitting text and reports a refused stop',async()=>{
  await show({state:'working'})
  await type('Later')
  const enter=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})
  await act(async()=>{field().dispatchEvent(enter)})
  expect(api.chatInput).not.toHaveBeenCalled()
  api.chatInput.mockResolvedValue(false)
  await click('.stop')
  expect(api.chatInput).toHaveBeenCalledWith('a','thread',null,-1)
  expect(query('.chat-warning').textContent).toContain('draft is safe')
  await act(async()=>{await vi.advanceTimersByTimeAsync(4010)})
  expect(api.chatHistory).toHaveBeenCalledTimes(2)
  await show({state:'working',wait:'background'})
  expect((query('.stop') as HTMLButtonElement).disabled).toBe(true)
})

it('makes a pasted picture path short and clickable without changing the user’s remaining text',async()=>{
  const image=vi.fn()
  const off=listenForImage('a',image)
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'/tmp/Preview\\ frame.png\nCheck **this**'}])
  await show()
  expect(query('.from-user .chat-prose').textContent).toBe('Preview frame.png\nCheck **this**')
  await click('.from-user .chat-image')
  expect(image).toHaveBeenCalledWith({paths:['/tmp/Preview frame.png'],index:0})
  off()
})

it('adds and removes a pasted file, preserving the question',async()=>{
  await show()
  await type('See this')
  api.pathForFile.mockReturnValue('/tmp/Cut 1.png')
  const files=new DataTransfer()
  files.items.add(new File(['image'],'Cut 1.png',{type:'image/png'}))
  await act(async()=>{
    field().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:files}))
  })
  expect(query('.draft-files button').textContent).toContain('Cut 1.png')
  await click('.draft-files button')
  expect(query('.draft-files')).toBeNull()
  expect(field().value).toBe('See this')
})

const work={
  steps:[{kind:'note',text:'I’ll check the timeline.'},
    {kind:'read',text:'intro.md',status:'completed'},{kind:'command',text:'ffprobe',status:'completed'},
    {kind:'agent',text:'Subagent finished'},{kind:'note',text:'I found the **overlap**.'},
    {kind:'edit',text:'timing.py',status:'running'}],
  files:['timing','scene','cut','mix','tests'].map(name=>({path:'audio/'+name+'.py',operation:'update',added:2,removed:1,preview:'-old\n+new\n+<em>safe</em>'}))
}
it('shows the latest public progress, earlier steps, actual task and a live clock without a side panel',async()=>{
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Fix the audio',work}])
  await show({state:'working',changedAt:Date.now()-61000})
  expect(query('.live-work .chat-prose strong')?.textContent).toBe('overlap')
  expect(query('.reply-progress').textContent).toContain('Editing timing.py')
  expect(query('.live-time').textContent).toContain('1m 01s')
  expect(query('.live-work').textContent).not.toContain('check the timeline')
  expect(query('.live-work').textContent).not.toContain('ffprobe')
  expect(query('.change-list')).toBeNull()
  expect(query('.live-files')?.textContent).toContain('Edited 5 files')
  await click('.live-files')
  expect(query('.change-list').textContent).toContain('timing.py')
  await click('.live-files')
  await click('.work-toggle')
  expect(query('.live-work').textContent).toContain('check the timeline')
  expect(query('.live-work').textContent).toContain('ffprobe')
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)})
  expect(query('.live-time').textContent).toContain('1m 02s')
  expect(query('.work-toggle').getAttribute('aria-expanded')).toBe('true')
  expect(api.chatInput).not.toHaveBeenCalled()
})
it('explains failures and unconfirmed work without presenting them as successful edits',async()=>{
  const steps=[{kind:'edit',text:'a file',status:'declined'},{kind:'command',text:'ffmpeg',status:'failed'},
    {kind:'edit',text:'clip.ts',status:'running'}]
  api.chatHistory.mockResolvedValue([{id:'1',role:'assistant',text:'Stopped',work:{steps,files:[],durationMs:3601000}}])
  await show()
  expect(query('.work-toggle').textContent).toContain('1h 0m 01s')
  await click('.work-toggle')
  expect(query('.work-steps').textContent).toContain('Edit a file · declined')
  expect(query('.work-steps').textContent).toContain('ffmpeg · failed')
  expect(query('.work-steps').textContent).not.toContain('Edited clip.ts')
  expect(query('.change-list')).toBeNull()
})
it('exposes a live background status and replaces stale activity with current work',async()=>{
  await show({state:'working',wait:'background',reason:'Still processing'})
  expect(query('[role=status]').textContent).toBe('Still processing')
  for(const [activity,label] of [['Running a private command','Running a command'],['Agent: edit','Working with a subagent'],
    ['Searching for anything','Searching'],['Reading .hidden','Using a tool'],['Writing file.txt','Writing file.txt']] as const) {
    await show({state:'working',activity})
    expect(query('[role=status]').textContent).toBe(label)
  }
})
it('folds completed work above the reply, with an expandable, read-only change list below',async()=>{
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Fix it'},
    {id:'2',role:'assistant',text:'Done.',work:{...work,durationMs:2757000,truncated:true}}])
  await show({state:'needs-you',wait:'turn'})
  expect(query('.work-toggle')?.textContent).toContain('Worked for 45m 57s')
  expect(query('.work-toggle').getAttribute('aria-expanded')).toBe('false')
  expect(query('.chat-column').textContent).not.toContain('ffprobe')
  await click('.work-toggle')
  expect(query('.work-steps').textContent).toContain('Ran ffprobe')
  expect(query('.work-steps').textContent).toContain('Subagent finished')
  expect(query('.work-steps').textContent).toContain('recent')
  await click('.work-toggle')
  expect(query('.change-list').textContent).toContain('Edited 5 files')
  expect(query('.change-list').textContent).toContain('+10')
  expect(query('.change-list').textContent).toContain('−5')
  expect(document.querySelectorAll('.change-file')).toHaveLength(3)
  await click('.more-files')
  expect(document.querySelectorAll('.change-file')).toHaveLength(5)
  await click('.change-file button')
  expect(query('.change-preview').textContent).toContain('+<em>safe</em>')
  expect(query('.change-preview em')).toBeNull()
  await click('.change-all')
  expect(document.querySelectorAll('.change-preview')).toHaveLength(5)
  await click('.change-all')
  expect(query('.change-preview')).toBeNull()
  expect(api.chatInput).not.toHaveBeenCalled()
})
it('uses only fresh live activity when the provider has not saved the work yet',async()=>{
  const time=Date.now()
  const steps=['Reading last-turn.md','Reading this-turn.md','Running a command'].map((label,n)=>({n,at:time+n-1,label,agent:null,image:null}))
  await act(async()=>root.render(createElement(Chat,{...props,steps,session:{...session,state:'working',changedAt:time}})))
  await act(async()=>{await vi.advanceTimersByTimeAsync(10)})
  expect(query('.chat-column').textContent).toContain('this-turn.md')
  expect(query('.work-line .work-icon.read')).toBeTruthy()
  expect(query('.chat-column').textContent).not.toContain('last-turn.md')
  expect(query('.reply-progress').textContent).toContain('Running a command')
  await show({state:'working',activity:'Reading audio.wav',changedAt:time})
  expect(query('.reply-progress').textContent).toContain('Reading audio.wav')
})
it('retries work-only tails, never renders a blank answer and shows the late reply once',async()=>{
  api.chatHistory.mockResolvedValueOnce([{id:'work',role:'assistant',text:'',work}])
    .mockResolvedValue([{id:'2',role:'assistant',text:'Ready.',work}])
  await show({state:'needs-you',wait:'turn'})
  expect(query('article')).toBeNull()
  await act(async()=>{await vi.advanceTimersByTimeAsync(450)})
  expect(query('article')?.textContent).toContain('Ready.')
})

it('reveals linked project files in Finder and explains when a target is unavailable',async()=>{
  api.chatHistory.mockResolvedValue([{id:'answer',role:'assistant',text:'Here’s your [Blender scene](Scene.blend).'}])
  api.chatFile.mockResolvedValueOnce(false).mockResolvedValue(true)
  await show()
  expect(query('.chat-file')?.textContent).toContain('Blender scene')
  await click('.chat-file')
  expect(api.chatFile).toHaveBeenCalledWith('a','Scene.blend')
  expect(query('[role=alert]').textContent).toContain('project')
  await click('.chat-file')
  expect(query('[role=alert]')).toBeNull()
})
it('shows known changes without inferring line counts for incomplete patches',async()=>{
  const files=[{path:'created.md',operation:'add',added:12,removed:0,preview:'+new',clipped:true},
    {path:'gone.md',operation:'delete'},{path:'other.py',operation:'update'},{path:'more.py',operation:'update'}]
  api.chatHistory.mockResolvedValue([{id:'1',role:'assistant',text:'Done',work:{steps:[],files,durationMs:5000}}])
  await show()
  expect(query('.work-duration').textContent).toContain('5s')
  expect(query('.change-head .change-count')).toBeNull()
  expect(query('.more-files').textContent).toContain('Show 1 more file')
  await click('.more-files')
  await click('.change-all')
  expect(query('.change-list').textContent).toContain('Partial preview')
  expect(query('.change-list').textContent).toContain('weren’t available')
  await click('.more-files')
  await click('.change-file button')
  expect(document.querySelectorAll('.change-preview')).toHaveLength(2)
})
it('refreshes the transcript after a burst of live steps, ahead of the four-second poll',async()=>{
  const changedAt=Date.now()
  const fresh=async(n:number)=>act(async()=>root.render(createElement(Chat,{...props,
    session:{...session,state:'working',changedAt},steps:[{label:'Running a command',at:changedAt,n,agent:null,image:null}]})))
  await show({state:'working',changedAt})
  await fresh(1)
  await fresh(2)
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Go',work:{steps:[{kind:'note',text:'Found it.'}],files:[]}}])
  await act(async()=>{await vi.advanceTimersByTimeAsync(480)})
  await act(async()=>{await vi.advanceTimersByTimeAsync(10)})
  expect(api.chatHistory).toHaveBeenCalledTimes(2)
  expect(query('.live-work').textContent).toContain('Found it.')
  expect(query('.reply-progress').textContent).toContain('Thinking')
})
it('keeps a running command visible while other tools finish and labels partial file lists',async()=>{
  const steps=[{kind:'command',text:'ffmpeg',status:'running'},{kind:'read',text:'clip.ts',status:'completed'}]
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Go',work:{...work,steps,filesTruncated:true}}])
  await show({state:'working'})
  expect(query('[role=status]').textContent).toBe('Running ffmpeg')
  expect(query('.live-files').textContent).toContain('Edited 5+ files')
  expect(query('.live-files .change-count')).toBeNull()
  await click('.live-files')
  expect(query('.change-head').textContent).toContain('Edited 5+ files')
  expect(query('.change-head .change-count')).toBeNull()
})
it('uses new host activity while an untimed saved step catches up',async()=>{
  const changedAt=Date.now()
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Go',work:{steps:[{kind:'tool',text:'upload',status:'completed'}],files:[]}}])
  await show({state:'working',changedAt})
  const steps=[{n:1,at:changedAt+3,label:'Reading song.wav',agent:null,image:null}]
  await act(async()=>root.render(createElement(Chat,{...props,steps,session:{...session,state:'working',changedAt}})))
  expect(query('[role=status]').textContent).toBe('Reading song.wav')
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Go',work:{steps:[{kind:'read',text:'song.wav',status:'completed'}],files:[]}}])
  await act(async()=>{await vi.advanceTimersByTimeAsync(480)})
  await act(async()=>{await vi.advanceTimersByTimeAsync(10)})
  expect(query('[role=status]').textContent).toContain('Thinking')
})
it('does one last read after a running session finishes on a partial reply',async()=>{
  const interim={id:'2',role:'assistant',text:'In progress'}
  api.chatHistory.mockResolvedValueOnce([interim]).mockResolvedValueOnce([interim])
    .mockResolvedValue([{...interim,text:'Finished'}])
  await show({state:'working'})
  await show({state:'needs-you',wait:'turn'})
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)})
  expect(query('article').textContent).toContain('Finished')
  await act(async()=>{await vi.advanceTimersByTimeAsync(6000)})
  expect(api.chatHistory).toHaveBeenCalledTimes(3)
})
it('retires activity from a slow command once the transcript reports its completion',async()=>{
  const changedAt=Date.now()-18000
  const steps=[{n:1,at:changedAt+16000,label:'Running a command',agent:null,image:null}]
  api.chatHistory.mockResolvedValue([{id:'1',role:'user',text:'Go',work:{files:[],
    steps:[{kind:'command',text:'npm test',at:changedAt+100,status:'completed'}]}}])
  await act(async()=>root.render(createElement(Chat,{...props,steps,session:{...session,state:'working',changedAt}})))
  await act(async()=>{await vi.advanceTimersByTimeAsync(5)})
  expect(query('.work-line').textContent).toContain('Ran npm test')
  expect(query('[role=status]').textContent).toContain('Thinking')
})
