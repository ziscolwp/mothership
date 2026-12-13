// Hosts of several versions side by side: after an update the app starts this version's host
// beside the one that still runs the open sessions. New sessions run on the new one at once; the
// old sessions stay where they are, marked, until they end or are restarted one by one.

import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hostDir } from '../src/host/protocol'
import { startHost } from '../src/host/server'
import type { RunningHost } from '../src/host/server'
import { HostClient } from '../src/main/host-client'
import { hostBuild, Hosts } from '../src/main/hosts'
import type { LiveSession } from '../src/shared/types'

const waitFor = async (check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> => {
  const until = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

describe('hosts of two versions', () => {
  const running: RunningHost[] = []
  let hosts: Hosts | null = null
  afterEach(async () => {
    hosts?.close()
    hosts = null
    for (const h of running.splice(0)) await h.stop()
  })
  const setup = async (): Promise<{ home: string; folder: string }> => {
    const home = await mkdtemp(join(tmpdir(), 'cs-hosts-'))
    const folder = await mkdtemp(join(tmpdir(), 'cs-hosts-work-'))
    process.env['CLIENT_SESSIONS_CLAUDE'] = join(import.meta.dirname, 'stub-claude.sh')
    process.env['CLIENT_SESSIONS_SHELL'] = '/bin/sh'
    process.env['CLIENT_SESSIONS_CLAUDE_DIR'] = join(home, 'claude')
    return { home, folder }
  }

  it('acknowledges a chat paste only at the current prompt, never into a permission, busy session or shell', async () => {
    const { home,folder } = await setup()
    const server = await startHost(home,{build:'chat'})
    running.push(server)
    const app = hosts = new Hosts({home,script:null,build:'chat'})
    await app.open()
    const tab = await app.start({cwd:folder})
    await waitFor(async () => (await app.list())[0]?.state === 'ready','the prompt')
    const end = (await app.snapshot(tab.id))!.end
    const send = async (text:string|null) => app.chat(tab.id,tab.claudeId,text,(await app.snapshot(tab.id))?.end ?? -1)
    expect(await app.chat(tab.id,'wrong thread','hello',end)).toBe(false)
    expect(await app.chat(tab.id,tab.claudeId,'hello',end-1)).toBe(false)
    expect(await send('hello')).toBe(true)
    await waitFor(async () => (await app.snapshot(tab.id))?.data.includes('hello')===true,'paste')
    server.sessions.hook(tab.id,{hook_event_name:'UserPromptSubmit'})
    expect(await send('wait')).toBe(false)
    server.sessions.hook(tab.id,{hook_event_name:'PermissionRequest'})
    expect(await send('yes')).toBe(false)
    expect(await send(null)).toBe(false)
    server.sessions.hook(tab.id,{hook_event_name:'ClaudeExit'})
    expect(await send('echo hello')).toBe(false)
    await app.closeSession(tab.id)
    expect(await send('hi')).toBe(false)
  })

  it('preserves a session when its account folder is missing on restart', async () => {
    const { home,folder } = await setup()
    const profileId='6538759d-627b-4cd8-8875-eea03df58ad0'
    const path=join(home,'claude',profileId)
    await mkdir(path,{recursive:true})
    const previous=process.env.CLIENT_SESSIONS_HOME
    process.env.CLIENT_SESSIONS_HOME=home
    try {
      running.push(await startHost(home,{build:'b2'}))
      hosts=new Hosts({home,script:null,build:'b2'})
      await hosts.open()
      const tab=await hosts.start({cwd:folder,provider:'claude',profileId})
      await rename(path,path+'-moved')
      await expect(hosts.restart(tab.id)).rejects.toThrow(/account/i)
      expect((await hosts.list()).map(s=>s.id)).toContain(tab.id)
    } finally {
      if(previous===undefined) delete process.env.CLIENT_SESSIONS_HOME
      else process.env.CLIENT_SESSIONS_HOME=previous
    }
  })

  it('keeps the open sessions on the old host, starts new ones on this version, and moves one over when asked', async () => {
    const { home, folder } = await setup()
    // The host from before the update (in the app folder itself), with one session open.
    let oldGone = false
    const before = await startHost(home, { onExit: () => (oldGone = true) })
    running.push(before)
    const app0 = new HostClient(home, null)
    await app0.open()
    const old = await app0.start({ cwd: folder, name: 'Old one' })
    await waitFor(async () => (await app0.list())[0]?.state === 'ready', 'the old session ready')
    app0.close()

    // The updated app: its own host, in a folder of its own.
    const now = await startHost(home, { build: 'b2' })
    running.push(now)
    expect(existsSync(join(hostDir(home, 'b2'), 'host.sock'))).toBe(true)
    hosts = new Hosts({ home, script: null, build: 'b2' })
    const all = hosts
    let latest: LiveSession[] = []
    all.on('changed', (list) => (latest = list))
    expect((await all.open()).build).toBe('b2')
    expect((await all.list()).map((s) => [s.name, s.stale === true])).toEqual([['Old one', true]])

    // A new session runs on this version, numbered after the old one in the same folder.
    const fresh = await all.start({ cwd: folder })
    expect(fresh.seq).toBe(2)
    expect(now.sessions.list().map((s) => s.id)).toEqual([fresh.id])
    expect(before.sessions.list().map((s) => s.id)).toEqual([old.id])
    expect((await all.list()).map((s) => [s.id, s.stale === true])).toEqual([[old.id, true], [fresh.id, false]])

    // Typing reaches the host that has the session, and its changes come back in one list.
    all.input(old.id, 'hello\r')
    await waitFor(() => latest.find((s) => s.id === old.id)?.state === 'needs-you', 'the old session finished its turn')
    expect(latest.map((s) => s.id)).toEqual([old.id, fresh.id])
    expect((await all.snapshot(old.id))?.data).toContain('you said: hello')
    // A name goes to every host: whichever writes the names next has it.
    await all.rename(fresh.claudeId, 'Fresh one')
    expect(latest.find((s) => s.id === fresh.id)?.name).toBe('Fresh one')

    // Resuming a conversation that is open on the old host shows that session, not a second one.
    expect((await all.start({ cwd: folder, resume: old.claudeId })).id).toBe(old.id)

    // Restarting the old session moves it onto this version, with its conversation, name and number.
    const moved = await all.restart(old.id)
    expect(moved).toMatchObject({ claudeId: old.claudeId, name: 'Old one', seq: 1 })
    expect(now.sessions.list().map((s) => s.id).sort()).toEqual([fresh.id, moved.id].sort())
    // The old host has nothing left: it is stopped.
    await waitFor(() => oldGone, 'the old host stopped')
    expect((await all.list()).every((s) => s.stale !== true)).toBe(true)
    expect((await all.list()).length).toBe(2)
  }, 30_000)

  it('stops an older host that has nothing open, and clears a folder a dead host left behind', async () => {
    const { home } = await setup()
    let oldGone = false
    running.push(await startHost(home, { build: 'b1', onExit: () => (oldGone = true) }))
    const dead = hostDir(home, 'dead')
    await mkdir(dead, { recursive: true })
    await writeFile(join(dead, 'host.sock'), '')
    running.push(await startHost(home, { build: 'b2' }))
    hosts = new Hosts({ home, script: null, build: 'b2' })
    await hosts.open()
    await waitFor(() => oldGone, 'the idle older host stopped')
    await waitFor(() => !existsSync(dead) && !existsSync(hostDir(home, 'b1')), 'the leftover folders cleared')
    expect(existsSync(hostDir(home, 'b2'))).toBe(true)
  })

  it('goes on without an older host that does not answer, and leaves its folder alone', async () => {
    const { home } = await setup()
    // Something listens on the socket and never says a word; its pid file names a live process.
    const stuck = hostDir(home, 'stuck')
    await mkdir(stuck, { recursive: true })
    await writeFile(join(stuck, 'host.pid'), `${process.pid}\n`)
    const silent = createServer((socket) => void socket.resume())
    await new Promise<void>((resolve) => silent.listen(join(stuck, 'host.sock'), () => resolve()))
    // A folder whose host is only now starting: no socket yet, but its process runs.
    const starting = hostDir(home, 'starting')
    await mkdir(starting, { recursive: true })
    await writeFile(join(starting, 'host.pid'), `${process.pid}\n`)
    try {
      running.push(await startHost(home, { build: 'b2' }))
      hosts = new Hosts({ home, script: null, build: 'b2', answerMs: 300 })
      const began = Date.now()
      expect((await hosts.open()).build).toBe('b2')
      expect(Date.now() - began).toBeLessThan(3000)
      expect(await hosts.list()).toEqual([])
      expect(existsSync(stuck) && existsSync(starting)).toBe(true)
    } finally {
      await new Promise<void>((resolve) => silent.close(() => resolve()))
    }
  })

  it('names a build by what the host code is', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cs-build-'))
    await mkdir(join(dir, 'chunks'))
    await writeFile(join(dir, 'host.js'), 'host v1')
    await writeFile(join(dir, 'index.js'), 'window v1')
    await writeFile(join(dir, 'chunks', 'a.js'), 'shared v1')
    const one = hostBuild(join(dir, 'host.js'))
    expect(one).toMatch(/^[0-9a-f]{10}$/)
    // The window's own code is not the host's.
    await writeFile(join(dir, 'index.js'), 'window v2')
    expect(hostBuild(join(dir, 'host.js'))).toBe(one)
    await writeFile(join(dir, 'chunks', 'a.js'), 'shared v2')
    expect(hostBuild(join(dir, 'host.js'))).not.toBe(one)
  })
})
