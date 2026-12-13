// A realistic number of clients in a throwaway workspace. All providers are stubs.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron as electron } from 'playwright-core'

const project = join(import.meta.dirname, '../..')
const scratch = await mkdtemp(join(tmpdir(), 'ms-sidebar-'))
const root = join(scratch, 'Clients')
const home = join(scratch, 'home')
const shots = join(project, '.e2e-tmp')
const teams = {
  'Ember Studio': ['Atlas Films', 'Cara Miles', 'Dawn Creative', 'Felix Lane', 'June Rivers', 'Lumen', 'Milo Gray', 'Nora James'],
  'North Media': ['Blue Oak', 'In Frame', 'Mirage', 'Reel Lab', 'Solace', 'True North Productions (Weekly Studio Podcast)'],
  'Slate': ['Bright', 'Fable Creative', 'Intro Studio', 'Maven', 'Rhythm', 'River', 'Sierra'],
  'Wave': ['Orbit', 'Rise']
}
for (const [agency, clients] of Object.entries(teams)) {
  for (const client of clients) await mkdir(join(root, agency, client, 'Base'), { recursive: true })
}
const cwd = join(root, 'Ember Studio', 'Milo Gray', '4')
for (const dir of [home, shots, cwd]) await mkdir(dir, { recursive: true })
await writeFile(join(home, 'config.json'), JSON.stringify({ roots: [root] }))
const usage = { usedPercent: 25, observedAt: Date.now(), resetsAt: Math.floor(Date.now() / 1000) + 5400 }
await writeFile(join(home, 'profiles.json'), JSON.stringify({ defaultId: 'codex', profiles: [{ id: 'codex', provider: 'codex', usage }] }))
const stub = join(scratch, 'assistant')
await writeFile(stub, '#!/bin/sh\nexit 1\n', { mode: 0o700 })
const env = { ...process.env, CLIENT_SESSIONS_HOME: home, CLIENT_SESSIONS_E2E: '1', CLIENT_SESSIONS_SHELL: '/bin/sh' }
for (const name of ['CLAUDE', 'CODEX', 'GROK']) {
  env['CLIENT_SESSIONS_' + name] = name === 'CLAUDE' ? join(project, 'test', 'stub-claude.sh') : stub
  env['CLIENT_SESSIONS_' + name + '_DIR'] = join(scratch, name)
  await mkdir(join(scratch, name), { recursive: true })
}
const executablePath = process.env.TEST_MOTHERSHIP || electronPath
const app = await electron.launch({ executablePath, args: process.env.TEST_MOTHERSHIP ? [] : [project], env })
const win = await app.firstWindow()
win.setDefaultTimeout(5000)
const nav = win.getByRole('navigation')
const button = name => nav.getByRole('button', { name, exact: true })
const search = nav.getByLabel('Find a client or session')
const shot = async name => {
  await win.mouse.move(610, 420)
  await nav.screenshot({ path: join(shots, 'sidebar-' + name + '.png'), animations: 'disabled' })
}
const errors = []
win.on('pageerror', e => errors.push(e.message))
try {
  await win.setViewportSize({ width: 1400, height: 960 })
  await button('June Rivers (Ember Studio)').waitFor()
  assert.equal(await nav.locator('.client').count(), 23)
  await shot('empty')
  const made = await win.evaluate(cwd => window.api.create({ cwd, name: 'Refine video layout', profileId: 'claude' }), cwd)
  assert.ok(made.ok)
  await nav.locator('.session-row.is-ready').click()
  await win.locator('.terminal-box').click()
  await win.keyboard.type('layout')
  await win.keyboard.press('Enter')
  await nav.getByText('Editing Timeline.tsx').waitFor()
  await shot('active')
  await win.locator('.terminal-box').click()
  await win.keyboard.press('Meta+k')
  assert.ok(await search.evaluate(el => document.activeElement === el), '⌘K should find clients from the terminal')
  await button('Ember Studio').click()
  assert.equal(await button('June Rivers (Ember Studio)').count(), 0)
  await search.fill('ember milo video 4')
  assert.equal(await nav.locator('.client').count(), 1)
  await button('New session in Milo Gray › Video 4').waitFor()
  assert.equal(await nav.locator('.session-row').count(), 1)
  await shot('search')
  await search.press('Escape')
  assert.equal(await search.inputValue(), '')
  assert.equal(await button('Ember Studio').getAttribute('aria-expanded'), 'false')
  await button('Ember Studio').click()
  await button('Milo Gray (Ember Studio)').hover()
  await button('Add Milo Gray to Favorites').click()
  assert.equal(await nav.locator('.client').count(), 23)
  await nav.getByRole('group', { name: 'Favorites', exact: true }).getByText('Milo Gray', { exact: true }).waitFor()
  await button('North Media').click()
  await button('June Rivers (Ember Studio)').hover()
  await button('Add June Rivers to Favorites').click()
  await shot('favorites')
  await win.reload()
  await button('Remove June Rivers from Favorites').waitFor({ state: 'attached' })
  assert.equal(await button('North Media').getAttribute('aria-expanded'), 'false')
  await button('Ember Studio').click()
  await search.fill('June')
  await button('June Rivers (Ember Studio)').hover()
  await button('Remove June Rivers from Favorites').click()
  await button('Clear search').click()
  assert.equal(await button('Ember Studio').getAttribute('aria-expanded'), 'false')
  await button('Ember Studio').click()
  await button('June Rivers (Ember Studio)').click()
  await nav.getByRole('button', { name: /^Folders/ }).click()
  await win.setViewportSize({ width: 860, height: 520 })
  await shot('compact')
  assert.equal(await nav.evaluate(el => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight), false)
  assert.ok(await nav.locator('.panel-scroll').evaluate(el => el.clientHeight > 100))
  await button('Choose folders').click()
  const folderSearch = nav.getByLabel('Find a folder')
  assert.ok(await folderSearch.evaluate(el => document.activeElement === el))
  await folderSearch.press('Escape')
  assert.ok(await button('Choose folders').evaluate(el => document.activeElement === el))
  await button('Choose folders').click()
  await nav.getByRole('checkbox', { name: 'Show Milo Gray', exact: true }).uncheck()
  await shot('choose')
  await button('Done').click()
  assert.equal(await button('Milo Gray (Ember Studio)').count(), 0)
  await win.evaluate(cwd => window.api.create({ cwd, name: 'Review captions', profileId: 'claude' }), cwd)
  await nav.locator('.session-row.is-ready').waitFor()
  await search.fill('Refine')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.send('menu:command', 'session-2'))
  await nav.locator('.session-row.is-ready[aria-current=true]').waitFor()
  assert.equal(await search.inputValue(), '')
  await win.setViewportSize({ width: 860, height: 680 })
  await button('Choose folders (1 hidden)').click()
  await shot('medium')
  assert.equal(await nav.evaluate(el => el.scrollHeight > el.clientHeight), false)
  await button('Done').click()
  await button('+ New session').click()
  await win.keyboard.press('Meta+k')
  assert.equal(await search.evaluate(el => document.activeElement === el), false)
  await win.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  console.log('Sidebar passed • search, restoration, favorites, hidden clients, small windows and modal focus')
} finally {
  await win.evaluate(async () => { for (const s of await window.api.sessions()) await window.api.close(s.id) }).catch(() => {})
  await app.close().catch(() => {})
  for (const build of await readdir(join(home, 'hosts')).catch(() => [])) {
    const pid = Number(await readFile(join(home, 'hosts', build, 'host.pid'), 'utf8').catch(() => 0))
    if (pid > 0) { try { process.kill(pid, 'SIGTERM') } catch {} }
  }
  await rm(scratch, { recursive: true, force: true })
}
