// Drives this build's window against the background host of the app that is installed now
// (/Applications/Mothership.app), on scratch folders: after an update, the open sessions stay with
// the host from before it, so the new window has to work with that host. Run it before installing:
//   npm run build && node test/e2e/old-host.mjs
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const project = join(import.meta.dirname, '../..')
const require = createRequire(project + '/')
await mkdir(join(project, '.e2e-tmp'), { recursive: true })
const { _electron: electron } = require('playwright-core')
const electronPath = require('electron')
// OLD_APP names another bundle to take the old host from (the default is the installed app).
const OLD = `${process.env.OLD_APP ?? '/Applications/Mothership.app'}/Contents`
const scratch = await mkdtemp(join(tmpdir(), 'cs-old-'))
const root = join(scratch, 'Clients'), home = join(scratch, 'home'), acme = join(root, 'Acme')
await mkdir(join(acme, 'Base'), { recursive: true }); await mkdir(home, { recursive: true })
await writeFile(join(home, 'config.json'), JSON.stringify({ roots: [root] }))
const env = { ...process.env, CLIENT_SESSIONS_HOME: home, CLIENT_SESSIONS_CODEX_DIR: join(scratch,'codex'), CLIENT_SESSIONS_GROK_DIR: join(scratch,'grok'), CLIENT_SESSIONS_CLAUDE: join(project, 'test', 'stub-claude.sh'), CLIENT_SESSIONS_SHELL: '/bin/sh', CLIENT_SESSIONS_CLAUDE_DIR: join(scratch, 'claude') }
const host = spawn(`${OLD}/Frameworks/Mothership Helper.app/Contents/MacOS/Mothership Helper`, [`${OLD}/Resources/app.asar/out/main/host.js`], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const check = (ok, m) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${m}`); if (!ok) failures.push(m) }
let app
try {
  let sock = null
  for (let i = 0; i < 80 && !sock; i++) { await sleep(100); sock = await new Promise((res) => { const s = connect(join(home, 'host.sock')); s.once('connect', () => res(s)); s.once('error', () => res(null)) }) }
  if (!sock) throw new Error('old host did not start')
  const replies = []
  let buf = ''
  sock.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { replies.push(JSON.parse(l)) } catch {} } })
  const call = async (c, seq) => { sock.write(JSON.stringify({ ...c, seq }) + '\n'); for (let i = 0; i < 80; i++) { const r = replies.find((x) => x.seq === seq); if (r) return r; await sleep(50) } throw new Error('no reply') }
  const hello = await call({ method: 'hello' }, 1)
  const started = await call({ method: 'start', request: { cwd: acme, name: 'Old one' } }, 2)
  check(started.ok, `the old host (pid ${hello.value.pid}, protocol ${hello.value.protocol}) started a session`)
  const unknown = await call({ method: 'steps', id: started.value.id }, 3)
  // A host from before Activity answers the unknown call with null; one of this version, with a list.
  const before = unknown.value === null
  check(unknown.ok === true, before ? 'the installed host is from before Activity: it answers the "steps" call with null' : 'the installed host already has Activity (it is this version or newer)')
  await sleep(600)
  sock.write(JSON.stringify({ method: 'input', id: started.value.id, data: 'hello\r', seq: 4 }) + '\n')
  await sleep(1500)
  const pidBefore = (await readFile(join(home, 'host.pid'), 'utf8')).trim()
  app = await electron.launch({ executablePath: electronPath, args: [project], env: { ...env, CLIENT_SESSIONS_E2E: '1' } })
  const win = await app.firstWindow()
  const errors = []
  win.on('pageerror', (e) => errors.push(String(e)))
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await win.setViewportSize({ width: 1400, height: 880 })
  const row = win.locator('.session-row', { hasText: 'Old one' })
  await row.waitFor({ timeout: 6000 }).catch(async (e) => {
    const list = await call({ method: 'list' }, 9)
    console.log('HOST LIST', JSON.stringify(list.value))
    console.log('PID FILE', await readFile(join(home, 'host.pid'), 'utf8').catch(() => 'none'), 'ERRORS', errors)
    console.log('PAGE', (await win.locator('body').innerText()).slice(0, 600))
    await win.screenshot({ path: join(project, '.e2e-tmp', 'old-host-fail.png') })
    throw e
  })
  const label = async () => (await row.getAttribute('aria-label')) ?? ''
  check((await label()).includes('To review') && (await row.innerText()).includes('Finished its turn'), `a session finished on the old host shows as To review (${await label()})`)
  check((await win.getByRole('group', { name: 'To review' }).count()) === 1, 'in the To review group')
  await row.click()
  await win.locator('.terminal-box .xterm-rows').waitFor()
  await sleep(500)
  check((await win.locator('.terminal-box .xterm-rows').innerText()).replace(/\n/g, '').includes('you said: hello'), 'its terminal shows the earlier output')
  check((await win.getByRole('button', { name: 'Activity', exact: true }).isDisabled()) === before, before ? 'the Activity button is off for it (no steps from that host)' : 'the Activity button is on')
  check((await win.getByRole('complementary', { name: 'Activity' }).count()) === (before ? 0 : 1), before ? 'and no empty Activity list shows' : 'and the Activity list shows')
  await win.locator('.terminal-box').click()
  await win.keyboard.type('zzz ')
  await win.keyboard.press('Meta+Backspace')
  await win.keyboard.type('ask to run')
  await win.keyboard.press('Enter')
  for (let i = 0; i < 60 && !(await label()).includes('Asks you'); i++) await sleep(100)
  check((await label()).includes('Asks you') && (await row.innerText()).includes('needs your permission'), `⌘⌫ works and a permission question from the old host shows as Asks you (${await label()})`)
  await win.keyboard.type('1')
  for (let i = 0; i < 60 && !(await label()).includes('Working'); i++) await sleep(100)
  check((await label()).includes('Working'), 'answering puts it back to Working')
  check((await readFile(join(home, 'host.pid'), 'utf8')).trim() === pidBefore && Number(pidBefore) === hello.value.pid, 'the old host is still the one running: the new app did not replace it')
  // A turn that ends while an agent still runs: with the swapped hook script the old host isn't
  // told, so the session stays at work; the turn after the agent reports back is the one that ends it.
  // (The "1" typed above is still on the stand-in's line: Enter sends it off as a turn of its own.)
  await win.keyboard.press('Enter')
  for (let i = 0; i < 60 && !/To review|Done/.test(await label()); i++) await sleep(100)
  await win.keyboard.type('bg render it')
  await win.keyboard.press('Enter')
  for (let i = 0; i < 60 && !/Working|Waiting/.test(await label()); i++) await sleep(100)
  await sleep(2500)
  check(/Working|Waiting/.test(await label()) && !(await label()).includes('To review'), `a turn that ends with an agent still running stays at work on the old host (${await label()})`)
  await win.keyboard.type('report')
  await win.keyboard.press('Enter')
  for (let i = 0; i < 60 && !/To review|Done/.test(await label()); i++) await sleep(100)
  check(/To review|Done/.test(await label()), `and is finished once the agent has reported back (${await label()})`)
  // This version's own host runs beside the old one, in a folder of its own.
  const builds = await readdir(join(home, 'hosts')).catch(() => [])
  const newPid = builds[0] ? (await readFile(join(home, 'hosts', builds[0], 'host.pid'), 'utf8').catch(() => '')).trim() : ''
  check(builds.length === 1 && newPid !== '' && newPid !== pidBefore, `this version started its own host beside it (pid ${newPid}, build ${builds[0]})`)
  check((await readFile(join(home, 'hook.sh'), 'utf8')).includes('background agents'), "the old host's hook script now holds back a turn that ends while agents still run")
  // The old session is marked, and says what to do about it.
  check((await row.locator('.row-stale').count()) === 1, 'the session on the old host is marked in the list')
  check((await win.locator('.banner.is-stale').innerText()).includes('Restart it to get the update'), 'and its page says how to move it to this version')
  await win.screenshot({ path: join(project, '.e2e-tmp', 'old-host.png') })
  // Restart to update: its conversation is picked up on this version's host, and the old host,
  // with nothing left open, stops.
  win.on('dialog', (d) => void d.accept())
  await win.getByRole('button', { name: 'Restart to update' }).click()
  for (let i = 0; i < 80 && !((await label()).includes('Ready') && (await row.locator('.row-stale').count()) === 0); i++) await sleep(100)
  check((await label()).includes('Ready') && (await row.locator('.row-stale').count()) === 0, `restarted, it runs on this version (${await label()})`)
  await sleep(600)
  check((await win.locator('.terminal-box .xterm-rows').innerText()).replace(/\n/g, '').includes('(resumed)'), 'with its conversation resumed')
  check((await win.locator('.banner.is-stale').count()) === 0, 'and the note about the update is gone')
  let oldAlive = true
  for (let i = 0; i < 50 && oldAlive; i++) { await sleep(100); try { process.kill(Number(pidBefore), 0) } catch { oldAlive = false } }
  check(!oldAlive, 'the old host, with nothing left open, has stopped')
  check(errors.length === 0, `no errors in the window (${errors.join(' | ')})`)
  await win.screenshot({ path: join(project, '.e2e-tmp', 'old-host-restarted.png') })
} finally {
  await app?.close().catch(() => {})
  host.kill('SIGTERM')
  // This version's host too (it outlives the window).
  for (const b of await readdir(join(home, 'hosts')).catch(() => [])) {
    const pid = Number((await readFile(join(home, 'hosts', b, 'host.pid'), 'utf8').catch(() => '0')).trim())
    if (pid > 0) try { process.kill(pid, 'SIGTERM') } catch {}
  }
  await sleep(500)
  await rm(scratch, { recursive: true, force: true })
}
console.log(failures.length ? `\n${failures.length} FAILED` : '\nall old-host checks passed')
process.exit(failures.length ? 1 : 0)
