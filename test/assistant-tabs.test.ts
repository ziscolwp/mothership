import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Sessions } from '../src/main/sessions'
import { writeHookFiles } from '../src/main/hooks'
import { Store } from '../src/main/store'
import type { Provider } from '../src/shared/profiles'

let sessions: Sessions | undefined
let dir: string
async function setup(provider: Provider) {
  dir = await mkdtemp(join(tmpdir(), 'ms-isolated-'))
  const bin = join(dir, 'test assistant')
  await writeFile(bin,'#!/bin/sh\necho "$CLIENT_SESSIONS_PROVIDER in $CLIENT_SESSIONS_ACCOUNT ${OPENAI_API_KEY+override}"\ncat\n',{mode:0o700})
  vi.stubEnv('OPENAI_API_KEY','')
  vi.stubEnv('CLIENT_SESSIONS_HOME',dir)
  vi.stubEnv('CLIENT_SESSIONS_' + provider.toUpperCase() + '_DIR',dir)
  vi.stubEnv('CLIENT_SESSIONS_' + provider.toUpperCase(),bin)
  vi.stubEnv('CLIENT_SESSIONS_SHELL','/bin/sh')
  const store = new Store(dir)
  await store.load()
  sessions = new Sessions(await writeHookFiles(dir),store)
  return sessions
}

afterEach(async () => {
  sessions?.stopAll()
  vi.unstubAllEnvs()
  if (dir) await rm(dir,{recursive:true,force:true})
})

describe('the session host',() => {
  it.each(['codex','grok','claude'] as const)('runs %s in its own home and keeps the selected provider',async provider=>{
    const live = await setup(provider)
    const tab = await live.start({ cwd:dir,provider,profileId:provider })
    expect(tab.provider).toBe(provider)
    expect(tab.profileId).toBe(provider)
    await vi.waitFor(()=>expect(live.snapshot(tab.id)?.data).toContain(provider+' in '+dir),{timeout:8000})
    expect(live.snapshot(tab.id)?.data).not.toContain('override')
    live.hook(tab.id,{hook_event_name:'SessionStart'})
    live.hook(tab.id,{hook_event_name:'Stop',last_assistant_message:'See [image](out/still.png)'})
    expect(live.steps(tab.id).at(-1)?.image).toBe(join(dir,'out/still.png'))
    expect(live.list()[0]?.state).toBe('needs-you')
    live.close(tab.id)
  })
  it('waits for a successful read before sharing external pictures',async()=>{
    const live = await setup('claude')
    const tab = await live.start({cwd:dir})
    const outside = join(tmpdir(),'other.png')
    const tool = {tool_name:'Read',tool_input:{file_path:outside}}
    live.hook(tab.id,{...tool,hook_event_name:'PreToolUse'})
    expect(live.steps(tab.id).at(-1)?.image).toBeNull()
    live.hook(tab.id,{...tool,hook_event_name:'PostToolUse'})
    expect(live.steps(tab.id).at(-1)).toMatchObject({image:outside,confirmed:true})
  })
  it('reports the title and weekly budget from the matching Grok profile',async()=>{
    const live=await setup('grok')
    const resetsAt = Math.floor(Date.now()/1000)+3600
    const report = {status:'ok',partialFailure:null,period:'weekly',usedPercent:28,resetsAt}
    const command = `#!/bin/sh
if [ "$1" = usage ]; then echo '${JSON.stringify(report)}'; else cat; fi
`
    await writeFile(join(dir,'test assistant'),command,{mode:0o700})
    const tab=await live.start({provider:'grok',cwd:dir})
    const dest=join(dir,'sessions',encodeURIComponent(dir),tab.claudeId)
    await mkdir(dest,{recursive:true})
    await writeFile(join(dest,'summary.json'),JSON.stringify({
      info:{cwd:dir,id:tab.claudeId},generated_title:'Studio stills',updated_at:new Date().toISOString(),num_messages:2
    }))
    live.hook(tab.id,{hook_event_name:'SessionStart'})
    live.hook(tab.id,{hook_event_name:'Stop'})
    await vi.waitFor(()=>expect(live.list()[0]).toMatchObject({title:'Studio stills',usage:{usedPercent:28}}),{timeout:6000})
  })
  it('rejects malformed profiles and commands before starting any assistant',async()=>{
    const live = await setup('claude')
    await expect(live.start({cwd:dir,provider:'other' as Provider})).rejects.toThrow()
    await expect(live.start({cwd:dir,profileId:'../invalid'})).rejects.toThrow()
    expect(live.list()).toHaveLength(0)
  })
  it('keeps weekly reports out of conversation state and clears them on a hard limit',async()=>{
    const live = await setup('claude')
    const tab = await live.start({cwd:dir})
    live.hook(tab.id,{hook_event_name:'WeeklyUsage',usedPercent:96,resetsAt:Math.floor(Date.now()/1000)+900})
    expect(live.list()[0]).toMatchObject({usage:{usedPercent:96},state:'starting'})
    live.hook(tab.id,{hook_event_name:'StopFailure',error:'rate_limit'})
    expect(live.list()[0]?.usage).toBeNull()
  })
})
