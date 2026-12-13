import { describe, expect, it } from 'vitest'
import { describeFolder } from '../src/shared/projects'
import { clientGroups, initials, parseFolds, sessionMatches } from '../src/renderer/sidebarModel'

const folder = (agency: string | null, name: string, video: string) =>
  describeFolder({ clientPath: ['/work', agency, name].filter(Boolean).join('/'), agency, root: '/work' }, video)
const first = folder('West', 'June Rivers', '1')
const other = folder('East', 'June Rivers', 'Base')
const second = folder('West', 'June Rivers', '2')
const solo = folder(null, 'Lumen', '1')
const projects = [first, second, other, solo]
const past = new Map([[first.clientPath, [
  { claudeId: 'a', cwd: first.path, name: 'Music edit', title: null, firstPrompt: null, lastAt: 42 },
  { claudeId: 'b', cwd: second.path, name: null, title: 'A tighter cut', firstPrompt: null, lastAt: 41 }
]]])
const groups = (query = '', saved: Record<string, boolean> = {}, hidden: readonly string[] = []) =>
  clientGroups(projects, hidden, past, query.split(' ').filter(Boolean), saved)

describe('sidebar groups', () => {
  it('moves a favorite to the top once, keeping the other agency and existing folders intact', () => {
    const list = groups('', { ['favorite:' + first.clientPath]: true })
    expect(list.map(g => g.label)).toEqual(['Favorites', 'Clients without an agency', 'East'])
    expect(list[0]?.clients[0]?.folders).toEqual([first, second])
    expect(list[2]?.clients[0]?.key).toBe(other.clientPath)
    expect(groups().map(g => g.label)).toEqual(['Clients without an agency', 'East', 'West'])
  })
  it('distinguishes agencies named Favorites from the personal group', () => {
    const named = folder('Favorites', 'Bloom', '3')
    const result = clientGroups([...projects, named], [], past, [], { ['favorite:' + first.clientPath]: true })
    expect(result.filter(g => g.label === 'Favorites').map(g => g.id)).toEqual(['favorites', 'agency:Favorites'])
  })
  it('searches across agency, client, folder and history, ignoring folds temporarily', () => {
    const folds = { 'fold:agency:West': true }
    expect(groups('', folds).at(-1)?.collapsed).toBe(true)
    expect(groups('west june video 2', folds)).toMatchObject([{ collapsed: false, clients: [{ inside: true, folders: [second], past: [] }] }])
    expect(groups('june tighter', folds)[0]?.clients[0]?.past.map(p => p.claudeId)).toEqual(['b'])
    expect(groups('east rivers')[0]?.clients[0]?.inside).toBe(false)
    expect(groups('missing')).toHaveLength(0)
    expect(groups('', folds).at(-1)?.collapsed).toBe(true)
  })
  it('respects hidden folders and clients while preserving numbering', () => {
    expect(groups('west', {}, [second.path])[0]?.clients[0]).toMatchObject({ folders: [first], folderNames: ['1', '2'] })
    expect(groups('west', { ['favorite:' + first.clientPath]: true }, [first.clientPath])).toEqual([])
    expect(groups('video 2', {}, [second.path])).toEqual([])
  })
  it('filters live sessions by location and title together', () => {
    const s = { name: 'Final mix', title: null, firstPrompt: null, seq: 1, cwd: first.path }
    expect(sessionMatches(s, projects, [], ['rivers', 'mix'])).toBe(true)
    expect(sessionMatches(s, projects, [], ['west', 'mix'])).toBe(true)
    expect(sessionMatches(s, projects, [], ['east', 'mix'])).toBe(false)
    expect(sessionMatches({ ...s, cwd: '/cut' }, projects, [], ['cut'])).toBe(true)
    expect(sessionMatches(s, projects, [], [])).toBe(true)
  })
  it('accepts only saved boolean state and restores existing paths', () => {
    expect(parseFolds('{"bad":1,"/work/a":true,"/work/b#folders":false}')).toEqual({ '/work/a': true, '/work/b#folders': false })
    for (const broken of [null, '{}', '[]', '{', 'null', 'false', '[true]']) expect(parseFolds(broken)).toEqual({})
  })
  it('gives compact, readable marks to real folder names', () => {
    expect(initials('Tina (Travel)')).toBe('TI')
    expect(['June Rivers (Film)', 'J', 'c-teleport', 'RHO', 'StudyTech.AI', '  3D Edit', 'Αθήνα', '🎬'].map(initials))
      .toEqual(['JR', 'J', 'CT', 'RH', 'ST', '3E', 'ΑΘ', '•'])
  })
})
