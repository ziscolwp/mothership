import { displayName, sessionName } from '../shared/names'
import { clientFolderOf, clientsOf, projectOf, whereLabel } from '../shared/projects'
import type { HistoryEntry, LiveSession, Project } from '../shared/types'

export type Folds = Readonly<Record<string, boolean>>

export function parseFolds(raw: string | null): Folds {
  try {
    const value: unknown = JSON.parse(raw ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter(([, on]) => typeof on === 'boolean'))
  } catch {
    return {}
  }
}

/** Keep the first two initials. Ignore parenthetical notes and separate camel case. */
export function initials(label: string): string {
  const words = label.normalize().replace(/\([^)]*\)/gu, ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').match(/[\p{L}\p{N}]+/gu) ?? []
  const [first, second] = words
  if (!first) return '•'
  const mark = second ? [first, second].map(word => [...word][0]).join('') : first
  return [...mark.toUpperCase()].slice(0, 2).join('')
}

function matches(text: string, words: readonly string[]): boolean {
  const lower = text.toLowerCase()
  return words.every(w => lower.includes(w))
}

export function sessionMatches(
  s: Pick<LiveSession, 'name' | 'title' | 'firstPrompt' | 'seq' | 'cwd'>,
  projects: readonly Project[], roots: readonly string[], words: readonly string[]
): boolean {
  if (!words.length) return true
  const place = projectOf(s.cwd, projects) ?? clientFolderOf(s.cwd, projects)
  return matches([sessionName(s), place?.agency, whereLabel(s.cwd, projects, roots)].join(' '), words)
}

export interface SidebarClient {
  readonly key: string
  readonly client: string
  readonly agency: string | null
  readonly inside: boolean
  readonly favorite: boolean
  readonly folders: readonly Project[]
  readonly folderNames: readonly string[]
  readonly past: readonly HistoryEntry[]
}

export interface ClientGroup {
  readonly id: string
  readonly label: string
  readonly collapsed: boolean
  readonly clients: readonly SidebarClient[]
}

/** Group only visible matches. A favorite moves to the top and keeps its path and agency. */
export function clientGroups(
  projects: readonly Project[], hidden: readonly string[],
  pastIn: ReadonlyMap<string, readonly HistoryEntry[]>, words: readonly string[], folds: Folds
): readonly ClientGroup[] {
  const off = new Set(hidden)
  const groups = new Map<string, SidebarClient[]>()
  for (const c of clientsOf(projects)) {
    if (off.has(c.key)) continue
    const name = [c.client, c.agency].join(' ')
    const inside = words.length > 0 && !matches(name, words)
    const all = c.projects.filter(p => p.path !== c.key)
    const folders = all.filter(p => !off.has(p.path) && (!inside || matches([name, p.title, p.name].join(' '), words)))
    const history = pastIn.get(c.key) ?? []
    const past = inside ? history.filter(e => matches([name, displayName(e)].join(' '), words)) : history
    if (inside && !past.length && !folders.length) continue
    const favorite = folds['favorite:' + c.key] === true
    const id = favorite ? 'favorites' : c.agency ? 'agency:' + c.agency : 'unassigned'
    const group = groups.get(id) ?? []
    // Hidden folders still count toward the next video's number.
    group.push({ key: c.key, client: c.client, agency: c.agency, favorite, folders, folderNames: all.map(p => p.name), past, inside })
    groups.set(id, group)
  }
  const rank = (id: string): number => id === 'favorites' ? 0 : id === 'unassigned' ? 1 : 2
  return [...groups].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(([id, clients]) => ({
      id, clients,
      label: id === 'favorites' ? 'Favorites' : clients[0]?.agency ?? 'Clients without an agency',
      collapsed: !words.length && folds['fold:' + id] === true
    }))
}
