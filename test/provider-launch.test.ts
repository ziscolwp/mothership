import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeHookFiles, parseEvent } from '../src/main/hooks'
import { launchCommand, relaunchLine } from '../src/main/shell'
import { assistantEnv, assistantProgram, loginArgs, readWeekly, sessionImages } from '../src/main/providerLaunch'
import { restartRequest } from '../src/main/restart'
import type { LiveSession } from '../src/shared/types'

const id = '0e5c2f8a-4b1d-4c3e-9f00-1234567890ab'
let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'ms-launch ')) })
afterEach(async () => rm(dir, { recursive: true, force: true }))

describe('direct assistant launch', () => {
  it.each(['claude','codex','grok'] as const)('starts %s without passing through another tool', async (provider) => {
    const kit = await writeHookFiles(dir)
    const bin = join(dir, 'my program')
    await writeFile(bin, '#!/bin/sh\npwd -L\nprintf "%s\\n" "$@"\n', { mode: 0o700 })
    const env = { ...assistantEnv(provider, dir, true), CLIENT_SESSIONS_TAB:'t-1', CLIENT_SESSIONS_KIT:dir,
      CLIENT_SESSIONS_USER_SHELL:'/usr/bin/true', CLIENT_SESSIONS_EVENTS:kit.events,
      CLIENT_SESSIONS_SETTINGS:kit.settings, CLIENT_SESSIONS_CLAUDE_ID:id, CLIENT_SESSIONS_CLAUDE:bin,
      CLIENT_SESSIONS_PROGRAM:bin, CLIENT_SESSIONS_CWD:dir, CLIENT_SESSIONS_NAME:'$(exit 99)' }
    const run = (resume:boolean) => execFileSync('/bin/sh',['-c',launchCommand(resume,true,provider)],{env,encoding:'utf8'})
    const output = run(false)
    expect(output.split('\n')[0]).toEqual(dir)
    expect(relaunchLine('/bin/zsh',id,true,provider)).toContain('assistant.sh')
    if (provider === 'codex') {
      expect(output).toContain('tui.terminal_title')
      expect(output).not.toContain(id)
    } else expect(output).toContain('--session-id\n' + id)
    if (provider === 'claude') expect(output).toContain('$(exit 99)')
    else expect(output).not.toContain('--settings')
    expect(run(true)).toContain((provider === 'codex' ? 'resume' : '--resume') + '\n' + id)
    expect(relaunchLine('/bin/zsh', id, true, provider)).toContain(id)
  })

  it('uses the normal Mac login for Claude when the CLI has no directory override', async () => {
    const standard = join(homedir(), '.claude')
    const normal = assistantEnv('claude',standard,true,{})
    expect(normal).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(assistantEnv('claude',standard,true,{CLAUDE_CONFIG_DIR: standard}).CLAUDE_CONFIG_DIR).toBe(standard)
    const kit = await writeHookFiles(dir)
    const bin = join(dir, 'show-scope')
    await writeFile(bin, '#!/bin/sh\nif [ -z "${CLAUDE_CONFIG_DIR+x}" ]; then echo normal; fi\n', {mode:0o700})
    const env = {...normal, CLAUDE_CONFIG_DIR:dir, CLIENT_SESSIONS_CLAUDE:bin}
    expect(execFileSync('/bin/sh',[join(kit.kit,'assistant.sh')],{env,encoding:'utf8'})).toContain('normal')
  })

  it('keeps provider secrets and parent session identifiers out of extra accounts', () => {
    const env = assistantEnv('codex',dir,true,{CODEX_THREAD_ID:id, OPENAI_API_KEY:'',CLAUDE_CODE_OAUTH_TOKEN:'',ELECTRON_RUN_AS_NODE:'1',CLIENT_SESSIONS_HOME:'/other', HOME:dir})
    expect(env.CODEX_HOME).toBe(dir)
    for (const key of ['CODEX_THREAD_ID','OPENAI_API_KEY','CLAUDE_CODE_OAUTH_TOKEN','ELECTRON_RUN_AS_NODE','CLIENT_SESSIONS_HOME']) expect(env).not.toHaveProperty(key)
    expect(assistantEnv('grok',dir,true).GROK_HOME).toBe(dir)
    expect(assistantEnv('claude',dir,true).CLAUDE_CONFIG_DIR).toBe(dir)
    expect(assistantEnv('claude',dir,false,{ANTHROPIC_MODEL:'custom'})).toMatchObject({ANTHROPIC_MODEL:'custom'})
    expect(loginArgs('claude')).toEqual(['auth','login','--claudeai'])
    expect(loginArgs('codex')).toEqual(['login'])
    expect(loginArgs('grok')).toEqual(['login','--oauth'])
    expect(assistantProgram('codex',{CLIENT_SESSIONS_CODEX:'/test/bin'})).toBe('/test/bin')
  })

  it('keeps the original profile on restart, and never gives Codex a fabricated resume ID', () => {
    const session = {cwd:dir, provider:'codex',profileId:id,claudeId:id,firstPrompt:'Hello',title:null,name:'Film'} as LiveSession
    expect(restartRequest(session)).toMatchObject({cwd:dir,provider:'codex', profileId:id,name:'Film'})
    expect(restartRequest(session)).not.toHaveProperty('resume')
    expect(restartRequest({...session, linked:true})).toMatchObject({resume:id,profileId:id})
    expect(restartRequest({...session,provider:'grok'})).toMatchObject({resume:id,profileId:id})
  })

  it('reports only the path of successful image reads to the host',async()=>{
    const kit = await writeHookFiles(dir)
    const settings = JSON.parse(await readFile(kit.settings,'utf8'))
    const command = settings.hooks.PostToolUse.find((m:{matcher:string})=>m.matcher==='^Read$').hooks[0].command
    const env = {CLIENT_SESSIONS_TAB:'t-1',CLIENT_SESSIONS_EVENTS:kit.events,PATH:'/usr/bin:/bin'}
    for(const file_path of ['/outside/test.txt','/outside/test.JPG']){
      const input = JSON.stringify({tool_name:'Read',hook_event_name:'PostToolUse',tool_input:{file_path},tool_response:{extra:'private data'}})
      execFileSync('/bin/sh',['-c',command],{env,input})
    }
    const files = await readdir(kit.events)
    expect(files).toHaveLength(1)
    expect(parseEvent(await readFile(join(kit.events,files[0]!),'utf8'))?.input).toEqual({
      tool_name:'Read',hook_event_name:'PostToolUse',tool_input:{file_path:'/outside/test.JPG'}
    })
  })

  it('captures weekly status without writing other status line fields to the inbox', async () => {
    const kit = await writeHookFiles(dir)
    const settings = JSON.parse(await readFile(kit.settings,'utf8'))
    const resets_at = Math.floor(Date.now()/1000)+6000
    const env = { ...process.env, CLIENT_SESSIONS_TAB:'t-usage', CLIENT_SESSIONS_EVENTS:kit.events }
    const send = (input:unknown) => execFileSync('/bin/sh',['-c',settings.statusLine.command],{input:JSON.stringify(input),env})
    send({rate_limits:{five_hour:{used_percentage:98}}})
    expect(await readdir(kit.events)).toEqual([])
    send({extra:'do not persist',rate_limits:{seven_day:{used_percentage:95.5,resets_at}}})
    const [file] = await readdir(kit.events)
    const text = await readFile(join(kit.events,file!), 'utf8')
    expect(text).not.toContain('do not persist')
    const usage = readWeekly(parseEvent(text)!.input)
    expect(usage).toMatchObject({usedPercent:95.5,resetsAt:resets_at})
    expect(readWeekly({hook_event_name:'WeeklyUsage', usedPercent:101,resetsAt:resets_at})).toBeUndefined()
    expect(readWeekly({hook_event_name:'WeeklyUsage', usedPercent:50,resetsAt:1})).toBeUndefined()
  })
  it('only adds local references from assistant text as session images', () => {
    expect(sessionImages(dir,'[shot](frame%201.png) and /elsewhere/frame.png ../outside.jpg \nframe.png')).toEqual([join(dir,'frame 1.png'), join(dir,'frame.png')])
  })
})
