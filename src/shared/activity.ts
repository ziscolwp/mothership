// What a session is doing, in words: one line per tool call, the gist of what Claude last said,
// and what it still waits for in the background. All from Claude Code's hook events.

import type { BackgroundTask } from './types'

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|avif)$/i

/** The last part of a path. */
const basename = (path: string): string => path.replace(/\/+$/, '').split('/').pop() ?? path

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

const oneLine = (text: string, max: number): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

/** `mcp__premiere-pro__set_playhead_position` → "premiere-pro: set playhead position". */
function mcpLabel(tool: string): string | null {
  const parts = /^mcp__(.+?)__(.+)$/.exec(tool)
  if (!parts) return null
  const server = (parts[1] ?? '').replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '').replace(/_/g, ' ')
  return `${server}: ${(parts[2] ?? '').replace(/[_-]+/g, ' ')}`
}

/** One line for a tool call, as it starts: "Running npm test", "Reading grid.png". */
export function describeTool(tool: string, input: Record<string, unknown> = {}): string {
  const file = str(input['file_path']) ?? str(input['notebook_path'])
  const name = file ? basename(file) : null
  switch (tool) {
    case 'Bash':
      return oneLine(`Running ${str(input['description']) ?? str(input['command']) ?? 'a command'}`, 120)
    case 'Read':
      return `Reading ${name ?? 'a file'}`
    case 'Edit':
    case 'NotebookEdit':
      return `Editing ${name ?? 'a file'}`
    case 'Write':
      return `Writing ${name ?? 'a file'}`
    case 'Grep':
    case 'Glob':
      return oneLine(`Searching for ${str(input['pattern']) ?? 'files'}`, 120)
    case 'Agent':
    case 'Task':
      return oneLine(`Agent: ${str(input['description']) ?? str(input['subagent_type']) ?? 'a task'}`, 120)
    case 'Skill':
      return `Using the ${str(input['skill']) ?? ''} skill`.replace('  ', ' ')
    case 'WebSearch':
      return oneLine(`Searching the web for ${str(input['query']) ?? 'something'}`, 120)
    case 'WebFetch':
      return oneLine(`Reading ${str(input['url']) ?? 'a web page'}`, 120)
    case 'AskUserQuestion':
      return 'Asking you a question'
    case 'ExitPlanMode':
      return 'Showing you its plan'
    default:
      return oneLine(mcpLabel(tool) ?? tool, 120)
  }
}

/** The image file a tool call opens (Read on a picture), or null. */
export function imageOf(tool: string, input: Record<string, unknown> = {}): string | null {
  const file = str(input['file_path'])
  return tool === 'Read' && file !== null && IMAGE.test(file) ? file : null
}

/** The question an AskUserQuestion call puts to you. */
export function questionOf(input: Record<string, unknown> = {}): string | null {
  const first = Array.isArray(input['questions']) ? (input['questions'][0] as { question?: unknown } | undefined) : undefined
  const q = str(first?.question)
  return q === null ? null : oneLine(q, 200)
}

/** Markdown marks dropped from one line: headings, bullets, bold, code ticks, links. */
const plain = (line: string): string =>
  line
    .replace(/^\s*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s+)/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim()

const lines = (message: string): string[] => message.split('\n').map(plain).filter((l) => l !== '' && !/^[-=|:\s]+$/.test(l))

/** True when what Claude said ends on a question to you. */
export function endsOnQuestion(message: string | undefined): boolean {
  const all = lines(message ?? '')
  return (all[all.length - 1] ?? '').endsWith('?')
}

/**
 * The gist of what Claude last said, in one line: its question when it ends on one, else how it
 * opens (Claude leads with the result).
 */
export function saidOf(message: string | undefined, max = 160): string | null {
  const all = lines(message ?? '')
  if (all.length === 0) return null
  const last = all[all.length - 1] ?? ''
  return oneLine(last.endsWith('?') ? last : (all[0] ?? ''), max)
}

/** Background work that wakes Claude when it finishes: agents and workflows, not a dev server. */
const WAKES = new Set(['subagent', 'workflow', 'teammate', 'cloud session', 'MCP task'])

const wakes = (t: BackgroundTask): boolean => WAKES.has(t.type ?? '')

/**
 * "Waiting for 2 background agents", or null when nothing that reports back still runs. `except`
 * is an agent that just finished: its own event still lists it.
 */
export function waitingOn(tasks: readonly BackgroundTask[] | undefined, except?: string): string | null {
  const waking = (tasks ?? []).filter((t) => wakes(t) && (except === undefined || t.id !== except))
  if (waking.length === 0) return null
  const only = waking.length === 1 ? waking[0] : undefined
  const what = only ? str(only.description) ?? str(only.name) ?? str(only.agent_type) : null
  return oneLine(`Waiting for ${waking.length} background ${waking.length === 1 ? 'agent' : 'agents'}${what ? `: ${what}` : ''}`, 140)
}

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * What a finished turn leaves running that doesn't report back: "2 commands and 1 monitor", or
 * null. (A dev server, a render, a watcher: Claude may still pick one up when it ends.)
 */
export function leftRunning(tasks: readonly BackgroundTask[] | undefined): string | null {
  const rest = (tasks ?? []).filter((t) => !wakes(t))
  const shells = rest.filter((t) => t.type === 'shell').length
  const monitors = rest.filter((t) => t.type === 'monitor').length
  const others = rest.length - shells - monitors
  const parts = [shells > 0 ? counted(shells, 'command') : null, monitors > 0 ? counted(monitors, 'monitor') : null, others > 0 ? counted(others, 'task') : null].filter((p): p is string => p !== null)
  return parts.length === 0 ? null : parts.length === 1 ? (parts[0] ?? null) : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

export interface FoundImage {
  /** `image/png`, `image/jpeg`… */
  readonly mime: string
  readonly base64: string
}

/**
 * Pictures inside a tool's answer (a screenshot an MCP tool hands back), in either shape tools
 * use: `{type:'image', data, mimeType}` or `{type:'image', source:{data, media_type}}`.
 */
export function imagesIn(response: unknown, limit = 4): FoundImage[] {
  const found: FoundImage[] = []
  const walk = (value: unknown, depth: number): void => {
    if (found.length >= limit || depth > 6 || typeof value !== 'object' || value === null) return
    if (Array.isArray(value)) {
      for (const v of value) walk(v, depth + 1)
      return
    }
    const o = value as Record<string, unknown>
    if (o['type'] === 'image') {
      const source = (typeof o['source'] === 'object' && o['source'] !== null ? o['source'] : o) as Record<string, unknown>
      const data = str(source['data']) ?? str(source['base64'])
      const mime = str(source['media_type']) ?? str(source['mimeType']) ?? str(o['mimeType'])
      if (data !== null && mime !== null && /^image\/[a-z0-9.+-]+$/i.test(mime)) {
        found.push({ mime: mime.toLowerCase(), base64: data })
        return
      }
    }
    for (const v of Object.values(o)) walk(v, depth + 1)
  }
  walk(response, 0)
  return found
}
