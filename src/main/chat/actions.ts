import type { ChatStep } from '../../shared/chat'
import { row, rows } from '../codex-io'
import type { Row } from '../codex-io'
import { codexChanges, projectPath } from './changes'
import type { Action } from './work'
import { narration } from './work'

type Status = ChatStep['status']
export function statusOf(input: unknown): Status {
  switch (input) {
    case 'in_progress': case 'inProgress': case 'pending': return 'running'
    case 'failed': case 'declined': case 'completed': return input
    default: return undefined
  }
}

const name = (input: unknown) =>
  typeof input === 'string' && /^[\w-]{1,64}$/.test(input) ? input.replace(/[_-]+/g,' ') : ''
const mcp = (server: unknown, tool: unknown) => [name(server),name(tool)].filter(Boolean).join(' · ') || 'tool'

const known = /^(?:pwd|ls|cat|head|tail|wc|grep|rg|find|stat|sort|uniq|which|file|du|df|sed|awk|jq|cp|mv|mkdir|touch|curl|git|node|npm|pnpm|yarn|bun|npx|tsc|vite|vitest|pytest|pip|python3?|uv|go|swift|cargo|ruby|make|cmake|ffmpeg|ffprobe|blender|sips|osascript|xcodebuild)$/i
const safePair = /^(?:(?:npm|pnpm|yarn|bun) (?:test|install|run (?:build|lint|dev|package|typecheck|test|e2e))|git (?:diff|log|status|show|add|commit|branch|rev-parse)|(?:cargo|go|swift) (?:build|test|run)|python3? -m (?:pytest|unittest)|npx (?:vitest|tsc))(?=\s|$)/

/** Identify familiar programs, never pass through arbitrary shell arguments or script text. */
export function commandName(input: unknown): string {
  if (typeof input !== 'string') return 'a command'
  const script = input.slice(0,2048).trim()
    .replace(/^(?:\/\S+\/)?(?:zsh|bash|sh)\s+-l?c\s+['"]?/, '').replace(/['"]$/, '')
  const names: string[] = []
  for (const raw of script.split(/(?:&&|\|\||[;|])/,4)) {
    const value = raw.trim().replace(/^(?:\/\S+\/)/,'')
    const program = value.split(/\s/,1)[0] ?? ''
    if (known.test(program)) names.push(safePair.exec(value)?.[0] ?? program)
  }
  return names.join(' · ') || 'a command'
}

export function codexAction(cwd: string, item: Row, at?: number): Action | undefined {
  const status = statusOf(item.status)
  const action = (kind: ChatStep['kind'], text: string): Action => ({step:{kind,text,status,at}})
  switch (item.type) {
    case 'agentMessage':
      if ((item.phase === 'commentary' || item.phase === 'partial_answer') && typeof item.text === 'string') {
        return {step:narration(item.text,at)}
      }
      return
    case 'commandExecution': {
      const first = rows(item.commandActions)[0]
      if (first?.type === 'read') return action('read',projectPath(cwd,first.path) ?? 'a file')
      if (first?.type === 'search') return action('search','project files')
      if (first?.type === 'listFiles') return action('read','folder contents')
      if (typeof item.command === 'string' || status) return action('command',commandName(item.command))
      return
    }
    case 'fileChange': {
      const changes = rows(item.changes)
      const path = changes.length === 1 && status !== 'failed' && status !== 'declined'
        ? projectPath(cwd,changes[0]?.path) : undefined
      const text = path || (changes.length > 1 ? changes.length+' files' : 'a file')
      return {...action('edit',text), files:status === 'completed' ? codexChanges(cwd,changes) : []}
    }
    case 'mcpToolCall': return action('tool',mcp(item.server,item.tool))
    case 'dynamicToolCall': return action('tool',mcp(item.namespace,item.tool))
    case 'collabAgentToolCall':
      return action('agent',item.tool === 'spawnAgent' ? 'Started a subagent' :
        item.tool === 'wait' ? 'Waited for subagents' : 'Coordinated subagents')
    case 'subAgentActivity':
      return action('agent',item.kind === 'completed' ? 'Subagent finished' :
        item.kind === 'started' ? 'Subagent started' : item.kind === 'interrupted' ? 'Subagent stopped' : 'Subagent update')
    case 'imageView': return action('image',projectPath(cwd,item.path) || 'an image')
    case 'imageGeneration': return action('tool','image generation')
    case 'webSearch': return action('search','the web')
    case 'plan': return action('tool','task plan')
    default: return
  }
}

export function claudeStep(cwd: string, call: Row, at?: number): ChatStep | undefined {
  const input = row(call.input)
  const file = projectPath(cwd,input.file_path ?? input.notebook_path)
  function step(kind: ChatStep['kind'], text: string): ChatStep {
    return {kind,text,at,status:'running'}
  }
  if (typeof call.name !== 'string' || !call.name) return
  switch (call.name) {
    case 'Bash': return step('command',commandName(input.command))
    case 'Read': return step('read',file || 'a file')
    case 'Edit': case 'Write': case 'MultiEdit': case 'NotebookEdit': return step('edit',file || 'a file')
    case 'Grep': case 'Glob': return step('search','project files')
    case 'Agent': case 'Task': return step('agent','Started a subagent')
    case 'WebSearch': case 'WebFetch': return step('search','the web')
    default: {
      const [,server,tool] = /^mcp__(.+?)__(.+)$/.exec(call.name) ?? []
      return step('tool',server ? mcp(server,tool) : name(call.name) || 'tool')
    }
  }
}

export function grokStep(cwd: string, update: Row): ChatStep {
  const status = statusOf(update.status)
  const path = projectPath(cwd,rows(update.locations)[0]?.path ?? row(update.rawInput).file_path)
  switch (update.kind) {
    case 'read': return {kind:'read',text:path || 'a file',status}
    case 'edit': return {kind:'edit',text:path || 'a file',status}
    case 'search': return {kind:'search',text:'project files',status}
    case 'execute': return {kind:'command',text:commandName(row(update.rawInput).command),status}
    default: return {kind:'tool',text:name(update.kind) || 'tool',status}
  }
}
