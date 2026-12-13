// Only the read-only portion of Codex's official stdio API. No socket, shell, or reading credentials.
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

export interface CodexProfile {
  readonly home: string
  readonly command: string
}

type Method = 'thread/list' | 'thread/read' | 'thread/items/list' | 'thread/turns/list' | 'account/read' | 'account/rateLimits/read'
export type Row = Record<string, unknown>
export const row = (value: unknown): Row =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
export const rows = (value: unknown): Row[] => Array.isArray(value) ? value.slice(0, 128).map(row) : []

export interface Reader {
  readonly request: (method: Method, params: Row) => Promise<Row | null>
  readonly release: () => void
  readonly stopped: () => boolean
}

const MAX_LINE = 16 * 1024 * 1024
const MAX_PENDING = 12
const TIMEOUT = 5_000

function environment(home: string): NodeJS.ProcessEnv {
  // Avoid inheriting API keys, account overrides or details about the session that launched the app.
  const env: NodeJS.ProcessEnv = { CODEX_HOME: home }
  for (const name of ['HOME', 'PATH', 'USER', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'LOGNAME']) {
    if (process.env[name] !== undefined) env[name] = process.env[name]
  }
  return env
}

type Reply = (data: Row | null) => void

function connect({ command, home }: CodexProfile) {
  const child = spawn(command, ['app-server', '--listen', 'stdio://'], {
    env: environment(home), cwd: home, stdio: ['pipe', 'pipe', 'ignore']
  })
  const pending = new Map<number, Reply>()
  let nextId = 0
  let stopped = false
  let partial = ''

  function close(): void {
    if (stopped) return
    stopped = true
    partial = ''
    for (const resolve of pending.values()) resolve(null)
    child.stdin.destroy()
    child.stdout.destroy()
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      child.kill()
      const force = setTimeout(() => child.kill('SIGKILL'), 1_000)
      force.unref()
      child.once('exit', () => clearTimeout(force))
    }
  }
  child.on('error', close).on('exit', close)
  child.stdin.on('error', close)
  child.stdout.on('error', close)
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    if (stopped) return
    let start = 0
    for (;;) {
      const end = chunk.indexOf('\n', start)
      partial += chunk.slice(start, end === -1 ? undefined : end)
      if (partial.length > MAX_LINE) return close()
      if (end === -1) return
      try {
        const message = row(JSON.parse(partial))
        if (typeof message.id === 'number' && !message.method) {
          pending.get(message.id)?.(message.error || !message.result ? null : row(message.result))
        }
      } catch { /* Unexpected output is not a protocol message. */ }
      partial = ''
      start = end + 1
    }
  })

  const send = (method: Method | 'initialize', params: Row): Promise<Row | null> => {
    if (stopped || pending.size >= MAX_PENDING) return Promise.resolve(null)
    return new Promise(resolve => {
      const id = ++nextId
      const timer = setTimeout(close, TIMEOUT)
      pending.set(id, value => {
        clearTimeout(timer)
        pending.delete(id)
        resolve(value)
      })
      child.stdin.write(JSON.stringify({ method, params, id }) + '\n')
    })
  }
  const ready = send('initialize', { clientInfo: { name: 'mothership', title: 'Mothership', version: '1' } })
    .then(reply => {
      if (!reply || stopped) return false
      child.stdin.write('{"method":"initialized"}\n')
      return true
    })
  return {
    request: async (method: Method, params: Row) => await ready ? send(method, params) : null,
    close,
    stopped: () => stopped,
    users: 0
  }
}

// Tabs can share a helper only within the same profile. The last idle tab releases the process.
const readers = new Map<string, ReturnType<typeof connect>>()

export async function acquire(profile: CodexProfile): Promise<Reader | null> {
  const { home, command } = profile
  if (!isAbsolute(home) || !isAbsolute(command) || command.includes('\0')) return null
  if (!(await stat(home).catch(() => null))?.isDirectory()) return null
  const key = JSON.stringify([home, command])
  const found = readers.get(key)
  if (!found && readers.size >= 6) return null
  const reader = found && !found.stopped() ? found : connect(profile)
  readers.set(key, reader)
  reader.users++
  let released = false
  return {
    request: reader.request,
    stopped: reader.stopped,
    release: () => {
      if (released) return
      released = true
      if (--reader.users > 0) return
      if (readers.get(key) === reader) readers.delete(key)
      reader.close()
    }
  }
}
