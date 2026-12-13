import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inspectAccount } from '../src/main/accountStatus'

let home: string
let command: string
const resetsAt = Math.floor(Date.now()/1000)+3000
const window = {usedPercent:35,resetsAt,windowDurationMins:10080}
const cli = async (script: string) => writeFile(command,'#!'+process.execPath+'\n'+script,{mode:0o700})
beforeEach(async()=>{
  home = await mkdtemp(join(tmpdir(),'profile check '))
  command = join(home,'mock cli')
  vi.stubEnv('CLAUDE_CODE_USE_BEDROCK','1')
  vi.stubEnv('CODEX_THREAD_ID','unrelated')
})
afterEach(async()=>{ vi.unstubAllEnvs(); await rm(home,{recursive:true,force:true}) })

async function codex(account: unknown, limits: unknown = null) {
  await cli(`
if (process.env.CODEX_HOME!==${JSON.stringify(home)} || process.env.CODEX_THREAD_ID) process.exit(1)
require('node:readline').createInterface({input:process.stdin}).on('line', line=>{
  const {method,id,params} = JSON.parse(line)
  if(!id) return
  const result = method==='initialize'?{}:method==='account/read' && params.refreshToken===false?
    ${JSON.stringify(account)}:method==='account/rateLimits/read'?${JSON.stringify(limits)}:null
  console.log(JSON.stringify({id,result}))
})
`)
  return inspectAccount('codex',command,home)
}

describe('native account checks',()=>{
  it('reports the Codex login, plan and the right two windows without returning raw fields',async()=>{
    const reply=await codex({account:{type:'chatgpt',email:'work@example.test',planType:'pro_lite',private:'discard'}},
      {rateLimitsByLimitId:{codex:{primary:window,secondary:{...window,windowDurationMins:300,usedPercent:0}}}})
    expect(reply.status).toMatchObject({state:'signed-in',email:'work@example.test',plan:'Pro Lite',fiveHour:{usedPercent:0}})
    expect(reply.usage).toMatchObject({usedPercent:35,resetsAt})
    expect(JSON.stringify(reply)).not.toContain('discard')
  })
  it('distinguishes an explicit logout, malformed data and non-subscription logins',async()=>{
    expect((await codex({account:null})).status.state).toBe('signed-out')
    expect((await codex({other:true})).status.state).toBe('unknown')
    expect((await codex({account:{type:'apiKey'}})).status).toMatchObject({state:'signed-in',plan:'API key'})
    const reply=await codex({account:{type:'chatgpt',email:'bad\nmail@example.test',planType:'not a plan'}},
      {rateLimits:{primary:{...window,resetsAt:null}}})
    expect(reply.status.state).toBe('signed-in')
    expect(reply.status.email).toBeUndefined()
    expect(reply.status.plan).toBeUndefined()
    expect(reply.usage).toBeUndefined()
  })
  it('uses the Claude profile directory for status and the local usage command, independently',async()=>{
    const d = new Date(Date.now()+86400_000)
    const date = d.toLocaleDateString('en-US',{month:'short',day:'numeric'})
    await cli(`
if(process.env.CLAUDE_CONFIG_DIR !== ${JSON.stringify(home)} || process.env.CLAUDE_CODE_USE_BEDROCK) process.exit(2)
const args = process.argv.slice(2).join(' ')
if (args==='auth status --json') console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',email:'edit@example.test',subscriptionType:'max',orgName:'discard'}))
else if (args==='--safe-mode /usage') console.log('Current week (all models) 9% used Resets ${date} at 9am')
else process.exit(3)
`)
    const result=await inspectAccount('claude',command,home)
    expect(result.status).toMatchObject({state:'signed-in',email:'edit@example.test',plan:'Max'})
    expect(result.usage?.usedPercent).toBe(9)
    expect(JSON.stringify(result)).not.toContain('discard')
  })
  it('recognizes Claude exit code one with loggedIn false and allows a missing email',async()=>{
    await cli('console.log(JSON.stringify({loggedIn:false}));process.exitCode=1')
    expect((await inspectAccount('claude',command,home)).status.state).toBe('signed-out')
    await cli('console.log(JSON.stringify({loggedIn:true,authMethod:"api_key"}))')
    expect((await inspectAccount('claude',command,home)).status).toMatchObject({state:'signed-in',plan:'API key'})
    await cli('console.log("unavailable")')
    expect((await inspectAccount('claude',command,home)).status.state).toBe('unknown')
  })
  it('checks Grok using only its own complete usage report',async()=>{
    await cli('console.log(JSON.stringify('+JSON.stringify({status:'ok',period:'weekly',partialFailure:null,usedPercent:81,resetsAt})+'))')
    expect(await inspectAccount('grok',command,home)).toMatchObject({status:{state:'signed-in'},usage:{usedPercent:81}})
    await cli('process.exitCode=1')
    expect((await inspectAccount('grok',command,home)).status.state).toBe('unknown')
  })
  it('does not run an unknown program or silently reuse the default home',async()=>{
    expect((await inspectAccount('claude','claude',home)).status.state).toBe('missing')
    expect((await inspectAccount('codex',command,home)).status.state).toBe('missing')
    await cli('process.exitCode=1')
    expect((await inspectAccount('codex',command,join(home,'absent'))).status.state).toBe('signed-out')
    expect((await inspectAccount('codex',command,home)).status.state).toBe('unknown')
  })
})
