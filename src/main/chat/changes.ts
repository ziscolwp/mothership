// Only reported edits. This module never opens a path or runs a command from the conversation.
import { relative, resolve } from 'node:path'
import type { ChatChange } from '../../shared/chat'
import type { Row } from '../codex-io'
import { row, rows } from '../codex-io'

const unsafe = /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]|^~|^\w+:|(?:^|\/)\.|(?:\.(?:pem|key|p12|pfx|cert)|_rsa|_ed25519)$|(?:^|\/)(?:credentials|secrets?)(?:\.|$)/i
export function projectPath(cwd: string, raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 4096) return
  const value = raw.replace(/^\.\//, '')
  if (unsafe.test(value)) return
  const path = relative(cwd, resolve(cwd, value))
  if (path && path.length <= 320 && !unsafe.test(path)) return path
}

const sensitive = /(?:bearer\s|authorization|password|token|credential|secret|api[ _-]?key|private[ _-]?key|https?:\/\/[^\s/]*@|[A-Za-z0-9_\-+/]{36,}|[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069])/i
const LIMIT = 3072

/** A compact preview of changed lines only. Context, headers and tool output stay in main. */
function summarize(path: string, operation: ChatChange['operation'], lines?: readonly string[]): ChatChange {
  if (!lines) return {path,operation}
  const display: string[] = []
  let added = 0
  let removed = 0
  let clipped = false
  let size = 0
  let hunk = false
  for (const line of lines) {
    if (line.startsWith('@@')) { hunk = true; continue }
    if (!hunk && /^(?:\+\+\+|---)\s/.test(line)) continue
    if (line.startsWith('+')) added++
    else if (line.startsWith('-')) removed++
    else continue
    if (size > LIMIT || display.length >= 60) { clipped = true; continue }
    const clean = sensitive.test(line) ? line[0] + ' [hidden]' : line
    if (clean.length > 240) clipped = true
    display.push(clean.length > 240 ? clean.slice(0,239)+'…' : clean)
    size += clean.length + 1
  }
  if (!display.length) return {path,operation}
  return {path,operation,added,removed,preview:display.join('\n'),...(clipped && {clipped})}
}

function contents(value: unknown, prefix: string): string[] | undefined {
  if (typeof value !== 'string' || !value || value.length > 512 * 1024) return
  const lines = value.replace(/\r?\n$/, '').split(/\r?\n/)
  return lines.map(line => prefix+line)
}

export function codexChanges(cwd: string, changes: unknown): ChatChange[] {
  return rows(changes).flatMap(change => {
    const kind = row(change.kind)
    const path = projectPath(cwd,kind.move_path ?? kind.movePath ?? change.path)
    if (!path || !projectPath(cwd,change.path)) return []
    const operation = kind.type === 'add' || kind.type === 'delete' ? kind.type : 'update'
    const diff = change.diff
    if (typeof diff !== 'string' || diff.length > 512 * 1024) return [{path,operation}]
    // Codex uses whole-file contents for creates and deletes, and hunks for updates.
    const lines = operation === 'update' || /^(?:--- [^\n]*\n\+\+\+ |@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/.test(diff)
      ? diff.split(/\r?\n/) : contents(diff,operation === 'add' ? '+' : '-')
    return [summarize(path,operation,lines)]
  })
}

/** Called only for a matching successful tool_result. Never treat a requested edit as applied. */
export function claudeChange(path: string, result: Row): ChatChange {
  const operation = result.type === 'create' ? 'add' : 'update'
  const hunks = rows(result.structuredPatch)
  const lines = hunks.flatMap(h => Array.isArray(h.lines) ? ['@@',...h.lines.filter((v): v is string => typeof v === 'string')] : [])
  return summarize(path,operation,lines.length ? lines : operation === 'add' ? contents(result.content,'+') : undefined)
}

export function combine(first: ChatChange, next: ChatChange): ChatChange {
  const operation = next.operation === 'delete' ? 'delete' : first.operation === 'add' ? 'add' : next.operation
  const counts = first.added === undefined || next.added === undefined ? {} : {
    added:first.added + next.added, removed:(first.removed ?? 0) + (next.removed ?? 0)
  }
  const preview = [first.preview,next.preview].filter(Boolean).join('\n⋯\n')
  const clipped = first.clipped || next.clipped || !first.preview || !next.preview || preview.length > LIMIT
  return {path:next.path,operation,...counts,...(preview && {preview:preview.slice(0,LIMIT)}),...(clipped && {clipped})}
}
