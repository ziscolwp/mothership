import { watchCodex } from './codex'
import { watchGrok } from './grok'
import { grokUsage } from './profiles'
import type { HookInput, LiveSession } from '../shared/types'
import type { Usage } from '../shared/profiles'

export interface Monitor {
  data?(chunk: string): void
  refresh?(): void
  close(): void
}

interface Options {
  readonly home: string
  readonly command: string
  readonly session: LiveSession
  readonly resume?: string
  readonly onUnlink: () => void
  readonly onThread: (id: string, title: string | null, firstPrompt: string | null) => void
  readonly onHook: (input: HookInput, replay?: boolean, confirmed?: boolean) => void
  readonly onUsage: (usage: Usage) => void
}

export function monitor({ home, command, session, resume, onThread, onUnlink, onHook, onUsage }: Options): Monitor | undefined {
  const { provider, claudeId, cwd } = session
  if (provider === 'codex') {
    return watchCodex({
      home, command, cwd, resume, onHook, onUnlink,
      onThread: ({ id, title, firstPrompt }) => onThread(id, title, firstPrompt),
      onUsage: ({ usedPercent, resetsAt }) => {
        if (resetsAt != null) onUsage({ usedPercent, resetsAt, observedAt: Date.now() })
      }
    })
  }
  if (provider === 'grok') {
    let active = true
    let checked = 0
    function refresh(): void {
      if (!active || Date.now() - checked < 60_000) return
      checked = Date.now()
      void grokUsage(command, home).then(usage => {
        if (active && usage) onUsage(usage)
      }).catch(() => undefined)
    }
    const watcher = watchGrok({ home, cwd, id: claudeId, resume: Boolean(resume), onHook,
      onTitle: (title, firstPrompt) => onThread(claudeId, title, firstPrompt) })
    return { refresh, close() { active = false; watcher.close() } }
  }
}
