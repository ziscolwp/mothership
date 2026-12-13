// Restart All Sessions: stops every session and the background host, then resumes each
// conversation in a fresh host. An update to the app only reaches the sessions' side (states,
// Activity) once the host that was started before it is gone; this does that in one step.

import type { Hello, StartRequest } from '../host/protocol'
import type { LiveSession } from '../shared/types'

/** The part of the host connection a restart uses. */
export interface Restartable {
  open(): Promise<Hello>
  list(): Promise<LiveSession[]>
  shutdown(): Promise<void>
  start(request: StartRequest): Promise<LiveSession>
}

/**
 * How a session starts again: its conversation resumed, or, when you never sent it a prompt
 * (there is no conversation to resume yet), a new one in the same folder with the same name.
 */
export function restartRequest(s: LiveSession): StartRequest {
  const account = { cwd: s.cwd, provider: s.provider, profileId: s.profileId }
  const talked = s.provider === 'codex' ? s.linked === true : s.firstPrompt !== null || s.title !== null
  return talked ? { ...account, resume: s.claudeId } : { ...account, name: s.name }
}

export interface Restarted {
  readonly started: number
  /** The sessions that could not be started again, with why. */
  readonly failed: readonly string[]
}

/** Stops the host and its sessions, waits for a new host, and starts each open session again, oldest first. */
export async function restartSessions(
  host: Restartable,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  /** Run once the new host answers, before any session starts in it. */
  prepare: () => Promise<void> = async () => undefined
): Promise<Restarted> {
  const open = (await host.list()).filter((s) => s.state !== 'ended').sort((a, b) => a.startedAt - b.startedAt)
  const old = (await host.open()).pid
  await host.shutdown().catch(() => undefined)
  // The old host takes a moment to go; opening the connection again starts a new one.
  let fresh = false
  for (let i = 0; i < 60 && !fresh; i++) {
    await pause(300)
    fresh = await host.open().then(
      (hello) => hello.pid !== old,
      () => false
    )
  }
  if (!fresh) throw new Error('The background host did not start again. Quit Mothership and open it again; your conversations are in each client’s list.')
  await prepare().catch(() => undefined)
  const failed: string[] = []
  let started = 0
  for (const s of open) {
    try {
      await host.start(restartRequest(s))
      started++
    } catch (err) {
      failed.push(`${s.name ?? s.title ?? s.firstPrompt ?? s.cwd}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { started, failed }
}
