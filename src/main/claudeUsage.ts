import { homedir } from 'node:os'
import { stripVTControlCharacters } from 'node:util'
import { spawn } from 'node-pty'
import type { Usage } from '../shared/profiles'

interface Windows {
  readonly usage?: Usage
  readonly fiveHour?: Usage
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const day = 86_400_000

// The usage screen supplies local wall-clock time, possibly including an IANA zone.
// Convert in that zone, even if a caller runs the app under a different TZ.
function wallTime(at: number, zone: string | undefined): number {
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone:zone, year:'numeric', month:'numeric', day:'numeric', hour:'numeric', minute:'numeric', hourCycle:'h23'
  })
  const parts = Object.fromEntries(date.formatToParts(at).map(p => [p.type, Number(p.value)]))
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!)
}

function resetTime(text: string, weekly: boolean, now: number): number | undefined {
  const match = /resets\s*(?:([a-z]{3})\s*(\d{1,2})\s*(?:at|,)?\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([^()]{1,64})\))?/i.exec(text)
  if (!match) return
  const [, month, date, hour, minute = '0', suffix, zone] = match
  if ((weekly && !month) || !Number(hour) || Number(hour) > 12 || Number(minute) > 59) return
  const hours = Number(hour) % 12 + (suffix?.toLowerCase() === 'pm' ? 12 : 0)
  const index = month ? months.indexOf(month.toLowerCase()) : -1
  if (month && (index < 0 || !Number(date) || Number(date) > 31)) return
  try {
    const local = new Date(wallTime(now, zone))
    for (const offset of [0,1]) {
      const target = month
        ? Date.UTC(local.getUTCFullYear()+offset, index, Number(date), hours, Number(minute))
        : Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()+offset, hours, Number(minute))
      if (month && new Date(target).getUTCMonth() !== index) continue
      let reset = target + (now - now % 60_000) - local.getTime()
      reset += target - wallTime(reset, zone)
      if (reset > now && reset - now <= (weekly ? 7*day : 5*3600_000) && wallTime(reset, zone) === target) {
        return reset / 1000
      }
    }
  } catch { /* A partial or unknown time zone cannot supply a reliable reset. */ }
  return
}

export function parseClaudeUsage(raw: string, observedAt: number): Windows {
  const text = stripVTControlCharacters(raw.replace(/\x1b\[\d*[CG]/g,' ')).replace(/\s+/g,' ')
  function read(label: RegExp, weekly: boolean): Usage | undefined {
    const start = label.exec(text)
    if (!start) return
    const section = text.slice(start.index + start[0].length, start.index + 520)
      .split(/current\s*(?:week|session)|extra\s*usage|usage\s*credits/i, 1)[0]!
    const percent = /(?:^|[^\d.-])(\d{1,3}(?:\.\d+)?)\s*%\s*used/i.exec(section)
    if (!percent || Number(percent[1]) > 100) return
    const resetsAt = resetTime(section.slice(percent.index),weekly,observedAt)
    if (resetsAt) return { usedPercent:Number(percent[1]), resetsAt, observedAt }
  }
  const usage = read(/current\s*week\s*\(\s*all\s*models\s*\)/i,true)
  const fiveHour = read(/current\s*session/i,false)
  return { ...(usage && {usage}), ...(fiveHour && {fiveHour}) }
}

/** One bounded, non-interactive look at the built-in /usage panel. No input, trust
 * confirmations, model prompts, user plugins, or saved terminal output. */
export function claudeUsage(command: string, env: Record<string,string>, observedAt: number): Promise<Windows> {
  return new Promise<Windows>(resolve => {
    const terminal = spawn(command, ['--safe-mode','/usage'], {
      cwd:homedir(), env:{...env, TERM:'xterm-256color', DISABLE_AUTOUPDATER:'1'},
      cols:150, rows:45, name:'xterm-256color'
    })
    let buffer = ''
    let done = false
    let settle: NodeJS.Timeout | undefined
    const deadline = setTimeout(() => finish(), 8_000)
    function finish(exited = false): void {
      if (done) return
      done = true
      clearTimeout(deadline)
      clearTimeout(settle)
      if (!exited) {
        try { terminal.kill('SIGKILL') } catch { /* already closed */ }
      }
      resolve(parseClaudeUsage(buffer,observedAt))
      buffer = ''
    }
    terminal.onExit(() => finish(true))
    terminal.onData(chunk => {
      if (done) return
      if (buffer.length + chunk.length > 128 * 1024) return finish()
      buffer += chunk
      clearTimeout(settle)
      settle = setTimeout(() => {
        if (parseClaudeUsage(buffer,observedAt).usage) finish()
      }, 220)
    })
  }).catch(() => ({}))
}
