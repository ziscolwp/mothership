import { describe, expect, it } from 'vitest'
import type { StartRequest } from '../src/host/protocol'
import { restartRequest, restartSessions } from '../src/main/restart'
import type { LiveSession } from '../src/shared/types'

const session = (over: Partial<LiveSession>): LiveSession => ({ id: 't-1', cwd: '/c/Wren', claudeId: 'aaaaaaaa-0000-4000-8000-000000000001', seq: 1, name: null, title: null, firstPrompt: null, state: 'needs-you', wait: 'turn', reason: null, startedAt: 1, changedAt: 1, exitCode: null, ...over })

describe('restarting every session', () => {
  it('resumes a conversation, and starts one you never prompted afresh with its name', () => {
    expect(restartRequest(session({ firstPrompt: 'cut video 5' }))).toEqual({ cwd: '/c/Wren', resume: 'aaaaaaaa-0000-4000-8000-000000000001' })
    expect(restartRequest(session({ title: 'Video 5 cut' }))).toMatchObject({ resume: 'aaaaaaaa-0000-4000-8000-000000000001' })
    expect(restartRequest(session({ name: 'Intro', state: 'ready' }))).toEqual({ cwd: '/c/Wren', name: 'Intro' })
  })

  it('stops the host, waits for the new one, then starts the open sessions again, oldest first', async () => {
    const calls: string[] = []
    const started: StartRequest[] = []
    let pid = 100
    let opens = 0
    const host = {
      open: async () => {
        opens++
        // The old host answers once more while it shuts down, then the new one does.
        if (calls.includes('shutdown') && opens > 3) pid = 200
        return { protocol: 1, pid, live: 0 }
      },
      list: async () => [session({ id: 'b', startedAt: 20, firstPrompt: 'second', claudeId: 'bbbbbbbb-0000-4000-8000-000000000002' }), session({ id: 'gone', state: 'ended', firstPrompt: 'x' }), session({ id: 'a', startedAt: 10, firstPrompt: 'first' })],
      shutdown: async () => void calls.push('shutdown'),
      start: async (request: StartRequest) => {
        if (request.resume?.startsWith('bbbb')) throw new Error('its drive is not connected')
        started.push(request)
        return session({})
      }
    }
    const result = await restartSessions(host, async () => undefined, async () => void calls.push('prepare'))
    expect(calls).toEqual(['shutdown', 'prepare'])
    expect(started).toEqual([{ cwd: '/c/Wren', resume: 'aaaaaaaa-0000-4000-8000-000000000001' }])
    expect(result).toEqual({ started: 1, failed: ['second: its drive is not connected'] })
  })

  it('says so when no new host comes up, and starts nothing', async () => {
    const host = { open: async () => ({ protocol: 1, pid: 100, live: 0 }), list: async () => [session({ firstPrompt: 'x' })], shutdown: async () => undefined, start: async () => Promise.reject(new Error('never')) }
    await expect(restartSessions(host, async () => undefined)).rejects.toThrow('did not start again')
  })
})
