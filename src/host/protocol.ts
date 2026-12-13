// How the app talks to a background host that keeps sessions running while the app is closed:
// one JSON object per line over a Unix socket (`host.sock`) in the host's folder.
//
// Each build of the host's code has a folder of its own (`<app folder>/hosts/<build>`), so an
// updated app starts its own host beside the one from before the update: new sessions run on the
// new code at once, and the sessions already open stay where they are until they end or are
// restarted. A host started without a build (the apps before this, and tests) uses the app folder.

import { join } from 'node:path'

import type { Project } from '../shared/types'
import type { AccountRef, LiveSession, Step } from '../shared/types'

/** Bumped when the messages change: an app and a host of different versions don't mix. */
export const PROTOCOL = 1

export interface StartRequest extends AccountRef {
  readonly cwd: string
  readonly resume?: string
  readonly name?: string | null
  readonly replaces?: string
  /** Its #n, picked by the app (it counts across every host). Hosts older than this pick their own. */
  readonly seq?: number
}

export type Call =
  | { readonly method: 'hello' }
  | { readonly method: 'list' }
  | { readonly method: 'snapshot'; readonly id: string }
  /** A session's Activity list. A host older than this call answers null. */
  | { readonly method: 'steps'; readonly id: string }
  | { readonly method: 'start'; readonly request: StartRequest }
  | { readonly method: 'input'; readonly id: string; readonly data: string }
  /** A guarded paste or stop. Only true confirms delivery. An old host returns null. */
  | { readonly method: 'chat'; readonly id: string; readonly thread: string; readonly text: string | null; readonly end: number }
  /** Starts Claude again in the terminal it left behind. */
  | { readonly method: 'relaunch'; readonly id: string }
  | { readonly method: 'resize'; readonly id: string; readonly cols: number; readonly rows: number }
  | { readonly method: 'close'; readonly id: string }
  | { readonly method: 'rename'; readonly claudeId: string; readonly name: string | null }
  | { readonly method: 'projects'; readonly projects: readonly Project[] }
  | { readonly method: 'shutdown' }

export type Request = Call & { readonly seq: number }

export interface Hello {
  readonly protocol: number
  readonly pid: number
  readonly live: number
  /** The binary the host runs on (left out by hosts older than this field). */
  readonly execPath?: string
  /** The build of the host's code (left out by hosts from before builds had their own folder). */
  readonly build?: string
}

export type Reply = { readonly seq: number; readonly ok: true; readonly value: unknown } | { readonly seq: number; readonly ok: false; readonly error: string }

export type HostEvent =
  | { readonly event: 'changed'; readonly sessions: readonly LiveSession[] }
  | { readonly event: 'data'; readonly id: string; readonly data: string; readonly end: number }
  | { readonly event: 'needsYou'; readonly session: LiveSession }
  | { readonly event: 'step'; readonly id: string; readonly step: Step }

/** Splits a stream of text into lines and hands each parsed one on. */
export function lineReader(onMessage: (value: unknown) => void): (chunk: Buffer | string) => void {
  let pending = ''
  return (chunk) => {
    pending += chunk.toString()
    let at = pending.indexOf('\n')
    while (at >= 0) {
      const line = pending.slice(0, at)
      pending = pending.slice(at + 1)
      if (line.trim() !== '') {
        try {
          onMessage(JSON.parse(line))
        } catch {
          // A line that isn't JSON is dropped.
        }
      }
      at = pending.indexOf('\n')
    }
  }
}

/** The folder of a host's own files: its socket, pid file, hook scripts and events. */
export const hostDir = (home: string, build: string | null): string => (build === null ? home : join(home, 'hosts', build))

export const socketPath = (dir: string): string => `${dir}/host.sock`
