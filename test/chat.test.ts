import { describe, expect, it } from 'vitest'
import { chatBytes, canReply, messageProblem } from '../src/shared/chatInput'
import { chatReady, shouldShowChat, mergePending } from '../src/renderer/chat/prompt'
import type { LiveSession } from '../src/shared/types'

const ready = {state:'ready', wait:null} as LiveSession
const working = {...ready, state:'working'} as const
const asked = {...ready, state:'needs-you',wait:'ask'} as const

describe('Chat and Terminal', () => {
  it('recognizes an empty assistant prompt including a dim placeholder', () => {
    expect(chatReady('codex','› Ask Codex to do anything',2,true,true)).toBe(true)
    expect(chatReady('codex','  › Ask Codex to do anything',4,false,true)).toBe(true)
    expect(chatReady('claude','❯ Try "make a plan"',2,true,true)).toBe(true)
    expect(chatReady('grok','> ',2,true,false)).toBe(true)
    expect(chatReady('codex','›',2,true,false)).toBe(true)
  })
  it('never mistakes a shell, menu or existing draft for a blank assistant input', () => {
    for (const [text,x] of [['❯ Yes, approve',2],['› 1. Run',2],['$ ',2],['› draft',2],['› draft',7],['› another',0],['',0]] as const) {
      expect(chatReady('codex',text,x,true,false)).toBe(false)
    }
    expect(chatReady('codex','› ',2,false,false)).toBe(false)
    expect(chatReady('codex','› Ask Codex to do anything else',2,false,true)).toBe(false)
    expect(chatReady('codex','› Ask Codex to do anything',2,true,false)).toBe(false)
    expect(chatReady('claude','❯ 1. Approve',2,true,true)).toBe(false)
  })
  it('follows approvals, state changes, newly typed input and manual mode',()=>{
    expect(shouldShowChat(ready,true,false)).toBe(true)
    expect(shouldShowChat(ready,false,false)).toBe(false)
    expect(shouldShowChat(ready,true,true)).toBe(false)
    expect(shouldShowChat(working,true,false)).toBe(true)
    expect(shouldShowChat(asked,true,false)).toBe(false)
    expect(shouldShowChat({...ready,state:'shell'},true,false)).toBe(false)
    expect(shouldShowChat({...ready,state:'ended'},true,false)).toBe(false)
    expect(shouldShowChat({...ready,state:'needs-you'},true,false)).toBe(false)
  })
  it('shows a submitted request once, even across late reads and repeated messages',()=>{
    const user = {id:'1',role:'user',text:'Again'} as const
    const reply = {id:'2',role:'assistant',text:'Done'} as const
    const pending = {message:{...user,id:'pending'},after:'2'}
    expect(mergePending([user,reply],pending)).toEqual([user,reply,pending.message])
    const saved=[user,reply,{...user,id:'3'}]
    expect(mergePending(saved,pending)).toEqual(saved)
    expect(mergePending([user],{message:user})).toEqual([user])
    expect(mergePending([reply])).toEqual([reply])
    expect(mergePending([],{message:user})).toEqual([user])
  })
})
describe('An explicit chat send',()=>{
  it('wraps a multiline paste once and allows a normal answer to a question',()=>{
    expect(chatBytes(ready,'Play this\nonce')).toBe('\x1b[200~Play this\ronce\x1b[201~\r')
    expect(chatBytes(ready,'See /tmp/Cut\\ 1.png')).toContain('/tmp/Cut\\ 1.png')
    expect(chatBytes(ready,'/Users/demo/file.png')).toContain('file.png')
    expect(canReply({...ready,state:'needs-you',wait:'question'})).toBe(true)
    expect(canReply({...ready,state:'needs-you',wait:'turn'})).toBe(true)
    expect(chatBytes(working,null)).toBe('\x1b')
    expect(chatBytes(ready,null)).toBeNull()
  })
  it('refuses control sequences, shell modes and accidental confirmations',()=>{
    for(const text of ['', '\t\n', '/exit','   ! pwd','\x1b[201~','ok\x03','hi\rbye','\u009b','x'.repeat(65537)]){
      expect(messageProblem(text)).toBeTruthy()
      expect(chatBytes(ready,text)).toBeNull()
    }
    for (const state of ['shell','ended','starting','working','needs-you'] as const) {
      expect(chatBytes({...ready,state},'hello')).toBeNull()
    }
    expect(chatBytes(asked,'yes')).toBeNull()
    expect(chatBytes(asked,null)).toBeNull()
    expect(chatBytes(ready,{})).toBeNull()
  })
})
