// @vitest-environment happy-dom
/// <reference lib="dom" />
import { act, createElement } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultPreferences } from '../src/shared/profiles'
import type { AccountStatus, Preferences, Profile } from '../src/shared/profiles'
import type { LiveSession } from '../src/shared/types'

const {Accounts,AssistantPicker} = await vi.importActual<{
  Accounts:ComponentType<{prefs:Preferences;sessions:LiveSession[];current?:LiveSession;onClose:()=>void}>
  AssistantPicker:ComponentType<{prefs:Preferences;value:string;onChange:(id:string)=>void}>
}>('../src/renderer/Accounts')

const now = Date.now()
const usage = (usedPercent:number, age=0) => ({usedPercent,resetsAt:Math.floor(now/1000)+1000,observedAt:now-age})
const signed = (email?:string):AccountStatus => ({state:'signed-in',checkedAt:now,email,plan:'Pro'})
const [main,codex,grok] = defaultPreferences().profiles as [Profile,Profile,Profile]
const other = {...main,builtin:false,label:'Studio',id:'other',status:signed('other@example.test'),usage:usage(93)}
const prefs:Preferences = {
  defaultId:'codex',threshold:90,fallbackId:'other',
  profiles:[{...main,status:signed('main@example.test'),usage:usage(0,36*60_000)},other,
    {...codex,status:{...signed('main@example.test'),fiveHour:usage(4)},usage:usage(45)},
    {...grok,status:{state:'unknown',checkedAt:now}}]
}
const api = {
  refreshAccounts:vi.fn(), addAccount:vi.fn(), removeAccount:vi.fn(), configure:vi.fn(),
  cancelSignIn:vi.fn()
}
const close=vi.fn()
let root: ReturnType<typeof createRoot>
const query = (selector:string) => document.querySelector<HTMLElement>(selector)!
const click = async (label:string) => {
  const button=Array.from(document.querySelectorAll('button')).find(el=>el.textContent?.trim()===label)
  expect(button,label).toBeTruthy()
  await act(async()=>{button!.click()})
}
const session = (state:string,profileId?:string)=>({state,profileId} as LiveSession)
const show = async (settings=prefs,current?:LiveSession) => {
  const sessions = [session('shell','codex'),session('ended','other'),...(current?[current]:[])]
  await act(async()=>{root.render(createElement(Accounts,{prefs:settings,current,sessions,onClose:close}))})
}
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('api',api)
  vi.stubGlobal('confirm',()=>true)
  api.refreshAccounts.mockResolvedValue({ok:true})
  document.body.innerHTML='<main></main>'
  root=createRoot(query('main'))
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('shows verified accounts independently of stale usage and defaults, and accepts a legacy Claude session',async()=>{
  await show(prefs,session('working'))
  expect(query('.account-summary').textContent).toContain('3 signed in')
  expect(query('.account-summary').textContent).toContain('1 open session')
  expect(query('[data-current=true]').textContent).toContain('main@example.test')
  expect(query('[data-current=true]').textContent).toContain('Last report')
  expect(query('[data-current=true]').textContent).toContain('0% used')
  expect(query('.account-list').textContent).toContain('4% used')
  expect(query('.account-list').textContent).toContain('Login unverified')
  expect(query('.account-list').textContent).toContain('/usage in Grok')
  expect(query('.next-login').textContent).toContain('Codex')
  expect(query('.current-login').textContent).toContain('Claude · main@example.test')
  await click('Set default')
  expect(query('.next-login').textContent).toContain('Claude')
  api.configure.mockResolvedValueOnce({ok:false,error:'Choose a threshold.'}).mockResolvedValueOnce({ok:true})
  await click('Save')
  expect(query('[role=alert]').textContent).toBe('Choose a threshold.')
  await click('Save')
  expect(close).toHaveBeenCalledOnce()
})

it('counts the same login once within a provider, and keeps matching emails on different providers distinct',async()=>{
  await show({...prefs,profiles:[...prefs.profiles,{...other,id:'extra',label:'Spare',status:signed('OTHER@example.test')}]})
  expect(query('.account-summary').textContent).toContain('3 signed in')
  expect(query('.account-list').textContent).toContain('Same email as Studio')
  expect(query('[data-current=true]')).toBeNull()
  expect(query('.current-login')).toBeNull()
})

it('distinguishes missing tools, signed out, missing quota and API billing and never shows expired data',async()=>{
  const expired={...usage(76),resetsAt:1}
  await show({...prefs,profiles:[
    {...main,status:{state:'missing',checkedAt:now}},
    {...codex,status:{state:'signed-out',checkedAt:now},usage:expired},
    {...grok,status:{...signed(),plan:'API key'}},
    {...other,usage:undefined,backupPaused:true},
    {...other,id:'more',provider:'codex',usage:undefined}
  ]})
  const content=query('.account-list').textContent
  for (const text of ['Install Claude','Signed out','API key','Backup paused','after your next reply','No weekly limit reported']) {
    expect(content).toContain(text)
  }
  expect(content).not.toContain('76%')
  await show(defaultPreferences())
  expect(query('.account-list').textContent).toContain('Checking')
})

it('can retry a failed refresh, remove an added account and show provider-specific add forms',async()=>{
  await show()
  api.refreshAccounts.mockRejectedValueOnce(new Error())
  await click('Refresh')
  expect(query('[role=alert]').textContent).toContain('refreshing')
  api.refreshAccounts.mockResolvedValueOnce({ok:false,error:'Try again.'})
  await click('Refresh')
  expect(query('[role=alert]').textContent).toBe('Try again.')
  api.removeAccount.mockResolvedValueOnce({ok:false,error:'Close sessions first.'}).mockResolvedValueOnce({ok:true})
  await click('Remove')
  expect(query('[role=alert]').textContent).toBe('Close sessions first.')
  await click('Remove')
  expect(api.removeAccount).toHaveBeenCalledWith('other')
  await click('+ Add Claude')
  expect((query('form select') as HTMLSelectElement).value).toBe('claude')
  await click('Back')
  await click('+ Add account')
  expect((query('form select') as HTMLSelectElement).value).toBe('codex')
  const label=query('input') as HTMLInputElement
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(label,'Archive')
    label.dispatchEvent(new Event('input',{bubbles:true}))
  })
  api.addAccount.mockResolvedValueOnce({ok:false,error:'Choose a different name.'})
  await click('Add & sign in')
  expect(api.addAccount).toHaveBeenCalledWith('codex','Archive')
  expect(query('[role=alert]').textContent).toContain('different name')
})

it('shows email for single and multiple profiles in the one-session picker',async()=>{
  const change=vi.fn()
  for (const id of ['codex','other']) {
    await act(async()=>{ root.render(createElement(AssistantPicker,{prefs,value:id,onChange:change})) })
    expect(query('.assistant-picker').textContent).toContain('main@example.test')
    await click('Codex')
    expect(change).toHaveBeenCalledWith('codex')
  }
  expect(query('select').textContent).toContain('other@example.test')
  await act(async()=>{
    const select=query('select') as HTMLSelectElement
    select.value='claude'
    select.dispatchEvent(new Event('change',{bubbles:true}))
  })
  expect(change).toHaveBeenCalledWith('claude')
})
