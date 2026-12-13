import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { profileHome, Profiles } from '../src/main/profiles'
import { conversationKey } from '../src/shared/names'
import { Workspace } from '../src/main/workspace'
import { Store } from '../src/main/store'
import type { LiveSession } from '../src/shared/types'

let home:string
let profiles: Profiles
let work: Workspace
let folder:string
const now = Date.now()
const reading = { usedPercent: 95, resetsAt:Math.floor(now/1000) + 1800, observedAt:now }
const thread = '743524cc-61ea-4381-9056-31c9b429ad76'
beforeEach(async()=>{
  home = await mkdtemp(join(tmpdir(),'ms-work-'))
  for (const cli of ['CLAUDE','CODEX','GROK']) vi.stubEnv('CLIENT_SESSIONS_'+cli+'_DIR',join(home,cli))
  folder = join(home,'Clients','Acme')
  await mkdir(folder,{recursive:true})
  const store = new Store(home)
  await store.load()
  await store.setRoots([join(home,'Clients')])
  profiles = new Profiles(home)
  await profiles.load()
  work = new Workspace(home,profiles,store)
})
afterEach(async()=>{vi.unstubAllEnvs(); await rm(home,{recursive:true,force:true})})

describe('the editor workspace',()=>{
  it('routes only fresh unpinned work and respects older conversations',async()=>{
    const backup=await profiles.add('claude','Studio')
    await profiles.configure({defaultId:'claude',threshold:95,fallbackId:backup.id})
    await work.observe([{id:'t-1',profileId:'claude',usage:reading,usageAt:now} as LiveSession])
    expect(work.request({cwd:folder}).profileId).toBe('claude')
    await profiles.record(backup.id,{...reading,usedPercent:25})
    expect(work.request({cwd:folder}).profileId).toBe(backup.id)
    expect(work.request({cwd:folder,resume:thread}).profileId).toBe('claude')
    expect(work.request({cwd:folder,profileId:'claude'}).profileId).toBe('claude')
    expect(work.request({cwd:folder,profileId:'codex'}).provider).toBe('codex')
    await work.observe([{id:'t-1',profileId:'claude',usage:null,usageAt:now+1} as LiveSession])
    expect(work.request({cwd:folder}).profileId).toBe('claude')
    expect(()=>work.request({cwd:folder,profileId:'unlisted'})).toThrow()
    expect(()=>work.request({cwd:folder,profileId:{}})).toThrow()
    expect(()=>work.request({cwd:folder,resume:42})).toThrow()
    expect(()=>work.request({cwd:'relative'})).toThrow()
  })
  it('pauses an optional idle backup on a hard error until fresh usage or a new sign-in',async()=>{
    vi.useFakeTimers({toFake:['Date']})
    try {
      vi.setSystemTime(now)
      const backup=await profiles.add('claude','Idle')
      await profiles.configure({defaultId:'claude',threshold:95,fallbackId:backup.id,allowUnreportedBackup:true})
      await profiles.record('claude',reading)
      expect(work.request({cwd:folder}).profileId).toBe(backup.id)
      await profiles.record(backup.id,{...reading,usedPercent:99})
      vi.setSystemTime(now+1)
      await work.observe([{profileId:backup.id,usage:null,usageAt:now+1} as LiveSession])
      await profiles.load()
      expect(work.request({cwd:folder}).profileId).toBe('claude')
      expect(work.request({cwd:folder,profileId:backup.id}).profileId).toBe(backup.id)
      vi.setSystemTime(now+2)
      await profiles.record(backup.id,{...reading,usedPercent:10,observedAt:now+2})
      expect(work.request({cwd:folder}).profileId).toBe(backup.id)
      vi.setSystemTime(now+3)
      await work.observe([{profileId:backup.id,usage:null,usageAt:now+3} as LiveSession])
      expect(work.request({cwd:folder}).profileId).toBe('claude')
      await profiles.clearUsage(backup.id)
      expect(work.request({cwd:folder}).profileId).toBe(backup.id)
    } finally {vi.useRealTimers()}
  })
  it('keeps old names intact and scopes duplicate conversation identifiers to their account', async()=>{
    const account = await profiles.add('claude','Post')
    expect(conversationKey({claudeId:thread})).toBe(thread)
    expect(conversationKey({claudeId:thread,profileId:'claude'})).toBe(thread)
    expect(conversationKey({claudeId:thread,profileId:account.id})).not.toBe(thread)
    const store = new Store(home)
    await store.load()
    await store.setName(thread, 'Original')
    await store.setName(conversationKey({claudeId:thread,profileId:account.id}), 'Copy')
    for (const id of ['claude',account.id]){
      const path = join(profileHome(home,'claude',id),'projects','proj')
      await mkdir(path,{recursive:true})
      await writeFile(join(path,thread+'.jsonl'),JSON.stringify({type:'user',cwd:folder,entrypoint:'cli',message:{role:'user',content:'Test'}})+'\n')
    }
    expect((await work.history()).map(e=>e.name).sort()).toEqual(['Copy','Original'])
  })
  it('reads additional Claude history from the right home and limits deletion to that account',async()=>{
    const profile=await profiles.add('claude','Work')
    const project=join(profileHome(home,'claude',profile.id),'projects','project')
    await mkdir(project,{recursive:true})
    const path=join(project,thread+'.jsonl')
    await writeFile(path,JSON.stringify({type:'user',cwd:folder,entrypoint:'cli',message:{role:'user',content:'Make a film'}})+'\n')
    expect(await work.history()).toMatchObject([{claudeId:thread,profileId:profile.id,provider:'claude'}])
    expect(await work.files(thread,profile.id)).toEqual([path])
    expect(await work.files(thread,'claude')).toEqual([])
    await expect(work.files(thread,'codex')).rejects.toThrow()
    await expect(work.files('../outside',profile.id)).rejects.toThrow()
  })
})
