// @vitest-environment happy-dom
/// <reference lib="dom" />
import { act, createElement } from 'react'
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultPreferences } from '../src/shared/profiles'
import { describeFolder } from '../src/shared/projects'
import type { LiveSession } from '../src/shared/types'

const { Sidebar } = await vi.importActual<{ Sidebar: ComponentType<typeof defaults> }>('../src/renderer/Sidebar')
const project = describeFolder({ root: '/work', clientPath: '/work/West/June Rivers', agency: 'West' }, '4')
const history = Array.from({ length: 5 }, (_, n) => ({
  cwd: project.path, name: 'Review ' + n, title: null, firstPrompt: null, claudeId: String(n), lastAt: Date.now()
}))
const running = (id: string, props: Partial<LiveSession> = {}): LiveSession => ({
  ...history[0]!, id, claudeId: id, seq: 1, name: 'Session ' + id, state: 'working', wait: null,
  reason: null, startedAt: Date.now(), changedAt: Date.now(), exitCode: null, ...props
})
const defaults = {
  prefs: defaultPreferences(), page: 'session', selected: null as string | null,
  history, sessions: [] as LiveSession[], projects: [project], roots: ['/work'], hidden: [] as string[], waiting: 0,
  onStartIn: vi.fn(), onNew: vi.fn(), onNewClient: vi.fn(), onNewVideo: vi.fn(), onAccounts: vi.fn(), onDefault: vi.fn(),
  onHome: vi.fn(), onSelect: vi.fn(), onResume: vi.fn(), onResumeEnded: vi.fn(), onShowFolders: vi.fn(),
  onNextNeedsYou: vi.fn(), onHistory: vi.fn(), onSettings: vi.fn(), onRename: vi.fn(), onDelete: vi.fn()
}
let root: ReturnType<typeof createRoot>
const show = (props: Partial<typeof defaults> = {}) => act(async () => {
  root.render(createElement(Sidebar, { ...defaults, ...props }))
})
const el = (selector: string) => document.querySelector<HTMLElement>(selector)!
const click = (selector: string) => act(async () => el(selector).click())
const type = (value: string, selector = '.sidebar-search') => act(async () => {
  const field = el(selector)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
})
const key = (name: string, metaKey = false) => act(async () => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: name, metaKey, bubbles: true, cancelable: true }))
})
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  document.body.innerHTML = '<main></main><input id="terminal">'
  root = createRoot(el('main'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('keeps the same client across the session, favorites, folder launch and history actions', async () => {
  await show({ sessions: [running('live')], selected: 'live' })
  expect(el('.session-row .client-mark').textContent).toBe('JR')
  expect(el('.client-toggle .client-mark').textContent).toBe('JR')
  await click('.favorite-button')
  expect(el('.agency-name').textContent).toBe('Favorites')
  expect(document.activeElement).toBe(el('.favorite-button'))
  await click('.client-toggle')
  expect(document.querySelectorAll('.past-row')).toHaveLength(3)
  await click('.more-past')
  expect(document.querySelectorAll('.past-row')).toHaveLength(5)
  await click('.more-past')
  await click('.resume-button')
  expect(defaults.onResume).toHaveBeenCalledWith(history[0])
  await click('.delete-button')
  expect(defaults.onDelete).toHaveBeenCalledWith('0', 'Review 0', undefined)
  await click('.folders-toggle')
  await click('.folder-row .start-here')
  await click('.client-row .start-here')
  expect(defaults.onStartIn.mock.calls).toEqual([[project.path], [project.clientPath]])
  await click('.new-video')
  expect(defaults.onNewVideo).toHaveBeenCalledWith({ client: project.client, clientPath: project.clientPath, existing: ['4'] })
  await click('.favorite-button')
  expect(el('.agency-name').textContent).toBe('West')
  await click('.agency-head button')
  expect(el('.client-row')).toBeNull()
})

it('shows work, prompts, reviews, idle and ended sessions without changing their shortcut numbers', async () => {
  const sessions = [
    running('ask', { state: 'needs-you', wait: 'question', said: 'Choose a take?' }),
    running('render', { activity: 'Editing the timeline', stale: true, provider: 'codex' }),
    running('bg', { wait: 'background', reason: 'Waiting for a render' }),
    running('review', { state: 'needs-you', wait: 'turn', reason: 'Check audio' }),
    running('ready', { state: 'ready', cwd: '/outside' }),
    running('done', { state: 'needs-you', wait: 'turn', seen: true }),
    running('asked', { state: 'needs-you', wait: 'question', seen: true, said: 'Ready?' }),
    running('shell', { state: 'shell' }), running('extra'), running('end', { state: 'ended', changedAt: 0 })
  ]
  await show({ sessions, waiting: 2 })
  expect(el('.session-row.is-asks').textContent).toContain('Choose a take?')
  expect(el('.is-waiting .row-detail').textContent).toBe('Waiting for a render')
  expect(el('.session-row.is-review').textContent).toContain('Check audio')
  expect(el('.is-asked .row-detail').textContent).toBe('Ready?')
  expect(el('.row-stale')).toBeTruthy()
  expect(el('.session-row.is-ended .row-key')).toBeNull()
  await click('.row-resume')
  expect(defaults.onResumeEnded).toHaveBeenCalledWith(sessions[9])
  expect(defaults.onSelect).not.toHaveBeenCalled()
  await type('timeline-missing')
  expect(el('.open-sessions .zone-count').textContent).toBe('0/10')
  await type('render')
  expect(el('.row-key').textContent).toBe('⌘2')
  await click('.row-select')
  expect(defaults.onSelect).toHaveBeenCalledWith('render')
  await click('.needs-jump')
  expect(defaults.onNextNeedsYou).toHaveBeenCalledOnce()
  expect(el('.open-sessions .zone-count').textContent).toBe('10')
})

it('returns focus and the scroll position to the prior view when keyboard search ends', async () => {
  await show()
  const terminal = el('#terminal')
  terminal.focus()
  el('.panel-scroll').scrollTop = 85
  await key('k', true)
  expect(document.activeElement).toBe(el('.sidebar-search'))
  await type('june video 4')
  expect(el('.panel-scroll').scrollTop).toBe(0)
  expect(el('.folder-name').textContent).toBe('Video 4')
  await key('Escape')
  expect(document.activeElement).toBe(terminal)
  expect(el('.panel-scroll').scrollTop).toBe(85)
  await type('unmatched')
  await click('[aria-label="Clear search"]')
  expect(document.activeElement).toBe(el('.sidebar-search'))
})

it('distinguishes a hidden list and an empty drive, and restores focus after choosing folders', async () => {
  await show({ projects: [] })
  expect(el('.client-list').textContent).toContain('No clients found')
  await show({ hidden: [project.clientPath, project.path] })
  expect(el('.client-list').textContent).toContain('All clients are hidden')
  const choose = '[aria-label="Choose folders (1 hidden)"]'
  await click(choose)
  await type('June', '.folders-search')
  await key('Escape')
  expect(el('.folders-panel')).toBeTruthy()
  await key('Escape')
  expect(document.activeElement).toBe(el(choose))
  await click(choose)
  await click('.show-agency input')
  expect(defaults.onShowFolders).toHaveBeenCalledWith([project.clientPath], true)
  await click('.folders-head button:first-of-type')
  await click('.folders-head button:last-of-type')
  expect(el('.folders-panel')).toBeNull()
})

it('reports a backup only for new sessions, and lets the editor choose another default', async () => {
  const prefs = defaultPreferences()
  const usage = (usedPercent: number) => ({ usedPercent, observedAt: Date.now(), resetsAt: Math.floor(Date.now()/1000) + 1500 })
  await show({ prefs: { ...prefs, fallbackId: 'codex', profiles: prefs.profiles.map(p => ({ ...p, usage: usage(p.id === 'claude' ? 96 : 0) })) } })
  expect(el('.weekly-line.high').textContent).toContain('Next · Codex')
  await click('.weekly-line')
  expect(defaults.onAccounts).toHaveBeenCalledOnce()
  await act(async () => {
    const select = el('.assistant-select select') as HTMLSelectElement
    select.value = 'codex'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(defaults.onDefault).toHaveBeenCalledWith('codex')
})

it('keeps a reported email on its own line without losing the provider or native picker', async () => {
  const prefs = defaultPreferences()
  const status = { state: 'signed-in' as const, email: 'editor@studio.example', checkedAt: Date.now() }
  await show({ prefs: { ...prefs, profiles: prefs.profiles.map(p => ({ ...p, status })) } })
  expect(el('.assistant-identity strong')?.textContent).toBe('Claude')
  expect(el('.assistant-identity small')?.textContent).toBe(status.email)
  expect(el('select option')?.textContent).toContain(status.email)
})

it('keeps an unfinished rename when a running session moves to review', async () => {
  const live = running('mix')
  const completed = running('mix', { state: 'needs-you', wait: 'turn', said: 'Done' })
  await show({ sessions: [live] })
  await click('.row-name .rename')
  await type('Music fix', '.row-name')
  const field = el('input.row-name')
  await show({ sessions: [completed], waiting: 1 })
  expect(el('input.row-name')).toBe(field)
  expect(el('.row-state').textContent).toBe('To review')
  await key('Enter')
  expect(defaults.onRename).toHaveBeenCalledWith('mix', 'Music fix')
  expect(el('.session-group.is-review .session-row')).toBeTruthy()
})

it('can manage single folders and mixed agency selections, including an offline root', async () => {
  const solo = describeFolder({ root: '/work', clientPath: '/work/Solo', agency: null }, null)
  const other = describeFolder({ root: '/work', clientPath: '/work/West/Elm', agency: 'West' }, '1')
  await show({ projects: [project, other, solo], hidden: [other.clientPath] })
  await click('.sidebar-bottom [aria-expanded]')
  expect((el('.show-agency input') as HTMLInputElement).indeterminate).toBe(true)
  await click('[aria-label="Show Solo"]')
  expect(defaults.onShowFolders).toHaveBeenCalledWith([solo.path], false)
  await click('[aria-label="Show June Rivers › Video 4"]')
  expect(defaults.onShowFolders).toHaveBeenCalledWith([project.path], false)
  await type('missing', '.folders-search')
  expect(el('.show-list').textContent).toContain('No folder matches')
  await show({ projects: [] })
  expect(el('.show-list').textContent).toContain('No folders found')
})
