// Turn the official Codex TUI and app-server events into Mothership's shared activity model.
import { isAbsolute, resolve, sep } from 'node:path'
import type { HookInput } from '../shared/types'
import type { Row } from './codex-io'
import { row, rows } from './codex-io'

export interface Usage {
  readonly usedPercent: number
  readonly resetsAt: number | null
}

export interface Title {
  readonly prefix: string
  readonly state: 'working' | 'ready' | 'ask'
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHORT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{5}\.\.\.$/i

/** CLI 0.177 truncates a 36-character thread ID to 29 characters plus three dots. */
export function readTitle(text: string): Title | null {
  const fields = text.replace(/^● /, '').split(' | ')
  const ask = /^\[ [!.] \] Action Required$/.test(fields[0] ?? '')
  if (ask) fields.shift()
  if (!/^(?:[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] )?codex$/.test(fields[0] ?? '')) return null
  const value = fields[1] ?? ''
  if (!UUID.test(value) && !SHORT.test(value)) return null
  const prefix = value.replace(/\.\.\.$/, '').toLowerCase()
  if (ask) return { prefix, state: 'ask' }
  if (fields[2] === 'Ready') return { prefix, state: 'ready' }
  return /^(Working|Thinking|Waiting)$/.test(fields[2] ?? '') ? { prefix, state: 'working' } : null
}

/** The title rounds percentages and cannot give the reset time. Only trust a genuine weekly window. */
export function weeklyLimit(response: Row | null): Usage | null {
  return codexLimit(response, 10080)
}

export function codexLimit(response: Row | null, minutes: 300 | 10080): Usage | null {
  const snapshot = row(row(response?.rateLimitsByLimitId).codex ?? response?.rateLimits)
  if (snapshot.limitId != null && snapshot.limitId !== 'codex') return null
  for (const window of [row(snapshot.primary), row(snapshot.secondary)]) {
    const {usedPercent, resetsAt} = window
    if (window.windowDurationMins !== minutes || typeof usedPercent !== 'number' || !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100) continue
    return { usedPercent, resetsAt: typeof resetsAt === 'number' && Number.isSafeInteger(resetsAt) && resetsAt > 0 ? resetsAt : null }
  }
  return null
}

const PICTURE = /\.(?:png|jpe?g|webp|gif|heic|avif|bmp|tiff?)$/i
const BLOCKED = /(?:^|\/)(?:\.(?:ssh|gnupg|aws|claude)|\.config\/(?:gcloud|op))(?:\/|$)|(?:\.(?:pem|key|p12|pfx|cert)|_rsa|_ed25519)$/i
const DATA = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i
const pre = (tool_name: string, tool_input: Row = {}): HookInput => ({ hook_event_name: 'PreToolUse', tool_name, tool_input })

function filePath(value: unknown, cwd: string): string | null {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\0\r\n]|^[a-z]+:/i.test(value)) return null
  const path = resolve(cwd, value)
  if (!isAbsolute(value) && !path.startsWith(resolve(cwd) + sep)) return null
  return BLOCKED.test(path) ? null : path
}

function picture(value: unknown, cwd: string): HookInput[] {
  const path = filePath(value, cwd)
  return path && PICTURE.test(path) ? [pre('Read', {file_path:path})] : []
}

function inline(url: unknown): HookInput[] {
  if (typeof url !== 'string' || url.length > 12 * 1024 * 1024) return []
  const match = DATA.exec(url)
  if (!match) return []
  const tool_response = { type:'image', mimeType:'image/' + match[1]?.toLowerCase(), data:match[2] }
  return [{ hook_event_name:'PostToolUse', tool_name:'Codex', tool_response }]
}

function images(value: unknown, cwd: string): HookInput[] {
  const parts = Array.isArray(value) ? value : [value]
  const found: HookInput[] = []
  for (const item of rows(parts).slice(0, 32)) {
    if (found.length >= 4) break
    if (item.type === 'localImage') found.push(...picture(item.path, cwd))
    if (item.type === 'image' && typeof item.data === 'string' && typeof item.mimeType === 'string') {
      found.push(...inline('data:' + item.mimeType + ';base64,' + item.data))
    } else if (item.type === 'image' || item.type === 'input_image' || item.type === 'inputImage') {
      found.push(...inline(item.url ?? item.image_url ?? item.imageUrl))
    }
  }
  return found
}

function label(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : ''
}

/** No command lines, raw tool output, or model reasoning are forwarded to the host. */
export function itemHooks(item: Row, cwd: string): HookInput[] {
  switch (item.type) {
    case 'imageView': return picture(item.path, cwd)
    case 'imageGeneration': {
      const file = picture(item.savedPath, cwd)
      if (file.length || typeof item.result !== 'string') return file
      return inline(item.result.startsWith('data:') ? item.result : 'data:image/png;base64,' + item.result)
    }
    case 'userMessage': return images(item.content, cwd)
    case 'mcpToolCall': {
      const name = 'mcp__' + (label(item.server) || 'Codex') + '__' + (label(item.tool) || 'tool')
      return [pre(name), ...images(row(item.result).content, cwd)]
    }
    case 'dynamicToolCall': return images(item.contentItems, cwd)
    case 'functionCallOutput': return images(item.output, cwd)
    case 'fileChange':
      return rows(item.changes).slice(0, 4).map(change => pre('Edit', { file_path: filePath(change.path, cwd) }))
    case 'commandExecution': {
      const kind = rows(item.commandActions)[0]
      const file = kind?.type === 'read' ? filePath(kind.path, cwd) : null
      return [file ? pre('Read', { file_path: file }) : pre('Bash')]
    }
    case 'collabAgentToolCall': return [pre('Agent')]
    case 'webSearch': return [pre('WebSearch')]
    default: return []
  }
}
