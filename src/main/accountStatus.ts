import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { AccountReport, AccountStatus, Provider, Usage } from '../shared/profiles'
import { claudeUsage } from './claudeUsage'
import { codexLimit } from './codex-events'
import { acquire, row } from './codex-io'
import { grokUsage } from './profiles'
import { assistantEnv } from './providerLaunch'

const plans = new Map(Object.entries({
  free:'Free', go:'Go', plus:'Plus', pro:'Pro', prolite:'Pro Lite', proplus:'Pro Plus', max:'Max',
  max5x:'Max 5×', max20x:'Max 20×', ultra:'Ultra', team:'Team', business:'Business', enterprise:'Enterprise',
  edu:'Edu', education:'Education', api:'API key', apikey:'API key', amazonbedrock:'Amazon Bedrock'
}))

function identity(address: unknown, tier: unknown): Pick<AccountStatus,'email'|'plan'> {
  const email = typeof address === 'string' && address.length <= 254 &&
    /^[^\s@\p{C}]+@[^\s@\p{C}]+$/u.test(address) ? address : undefined
  const plan = typeof tier === 'string' && tier.length <= 40 ? plans.get(tier.toLowerCase().replace(/[_ -]/g,'')) : undefined
  return { ...(email && {email}), ...(plan && {plan}) }
}

const state = (state: AccountStatus['state'], checkedAt: number): AccountReport => ({status:{state,checkedAt}})

async function codex(command: string, home: string, checkedAt: number): Promise<AccountReport> {
  const reader = await acquire({command,home})
  if (!reader) return state('unknown',checkedAt)
  try {
    const result = await reader.request('account/read',{refreshToken:false})
    if (result?.account === null) return state('signed-out',checkedAt)
    const account = row(result?.account)
    if (account.type === 'apiKey' || account.type === 'amazonBedrock') {
      return { status:{state:'signed-in',checkedAt,...identity(undefined,account.type)} }
    }
    if (account.type !== 'chatgpt') return state('unknown',checkedAt)
    const limits = await reader.request('account/rateLimits/read',{})
    function window(minutes: 300 | 10080): Usage | undefined {
      const reading = codexLimit(limits,minutes)
      if (!reading?.resetsAt || reading.resetsAt*1000 <= checkedAt ||
        reading.resetsAt*1000 - checkedAt > minutes*60_000) return
      return { usedPercent:reading.usedPercent, resetsAt:reading.resetsAt, observedAt:checkedAt }
    }
    const fiveHour = window(300)
    const usage = window(10080)
    return {
      status:{ state:'signed-in',checkedAt,...identity(account.email,account.planType), ...(fiveHour && {fiveHour}) },
      ...(usage && {usage})
    }
  } finally { reader.release() }
}

async function claude(command: string, home: string, checkedAt: number): Promise<AccountReport> {
  const { HOME, PATH, USER, SHELL, TMPDIR, LANG, LOGNAME, CLAUDE_CONFIG_DIR } = process.env
  const env = assistantEnv('claude',home,true,{HOME,PATH,USER,SHELL,TMPDIR,LANG,LOGNAME,CLAUDE_CONFIG_DIR})
  const login = await new Promise<Record<string,unknown>>(resolve => {
    const child = execFile(command,['auth','status','--json'], {
      env, cwd:home, timeout:5_000, maxBuffer:128*1024, killSignal:'SIGKILL'
    }, (error,output) => {
      try {
        const result = row(JSON.parse(output))
        // Claude prints a valid negative status with exit code 1.
        resolve(!error || (error.code === 1 && result.loggedIn === false) ? result : {})
      } catch { resolve({}) }
    })
    child.stdin?.end()
  })
  if (login.loggedIn !== true) return state(login.loggedIn === false ? 'signed-out' : 'unknown',checkedAt)
  const api = login.authMethod === 'api_key' || login.authMethod === 'api_key_helper'
  const info = identity(api ? undefined : login.email,api ? 'apiKey' : login.subscriptionType)
  const limits = login.authMethod === 'claude.ai' || (!api && login.subscriptionType)
    ? await claudeUsage(command,env,checkedAt) : {}
  return {
    status: {state:'signed-in',checkedAt,...info,...(limits.fiveHour && {fiveHour:limits.fiveHour})},
    ...(limits.usage && {usage:limits.usage})
  }
}

/** Only main-process paths and fixed, read-only operations. Never pass raw errors to the window. */
export async function inspectAccount(provider: Provider, command: string, home: string): Promise<AccountReport> {
  const checkedAt = Date.now()
  if (!isAbsolute(command) || !await access(command,constants.X_OK).then(()=>true,()=>false)) return state('missing',checkedAt)
  try {
    if (!isAbsolute(home) || !(await stat(home)).isDirectory()) return state('unknown',checkedAt)
    if (provider === 'claude') return await claude(command,home,checkedAt)
    if (provider === 'codex') return await codex(command,home,checkedAt)
    const usage = await grokUsage(command,home)
    return usage ? { ...state('signed-in',checkedAt), usage } : state('unknown',checkedAt)
  } catch (error) {
    return state((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'signed-out' : 'unknown',checkedAt)
  }
}
