// Exercise assistant selection and image review entirely inside disposable account homes.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron as electron } from 'playwright-core'

const project = join(import.meta.dirname, '../..')
const scratch = await mkdtemp(join(tmpdir(), 'ms-ui-'))
const home = join(scratch,'home')
const root = join(scratch,'Clients')
const folder = join(root,'Solace','Video 4')
const shots = join(project,'.e2e-tmp')
const stub = join(scratch,'assistant')
for (const path of [folder,home,shots,join(root,'Orbit','1'),join(root,'Orbit','2')]) await mkdir(path,{recursive:true})
await copyFile(join(project,'build','icon.png'),join(folder,'Cut 01.png'))
await copyFile(join(project,'build','icon.png'),join(folder,'frame.png'))
await writeFile(join(home,'config.json'),JSON.stringify({roots:[root]}))
const backup='326a4843-4cc2-417d-839b-2499eaf1ca41'
await mkdir(join(home,'claude',backup),{recursive:true})
await mkdir(join(scratch,'CLAUDE'),{recursive:true})
const usage=usedPercent=>({usedPercent,observedAt:Date.now(),resetsAt:Math.floor(Date.now()/1000)+6000})
await writeFile(join(home,'profiles.json'),JSON.stringify({
  profiles:[{id:'claude',provider:'claude',usage:usage(95)},{id:backup,provider:'claude',label:'Studio',usage:usage(42)}],
  threshold:95,defaultId:'claude',fallbackId:backup
}))
await writeFile(stub,`#!/bin/sh
case "$1" in
  auth|login) echo "Signed in to test assistant"; exit 0 ;;
  usage|app-server) exit 1 ;;
esac
echo "Started $CLIENT_SESSIONS_PROVIDER"
cat
`,{mode:0o700})
const env = {...process.env, CLIENT_SESSIONS_HOME:home, CLIENT_SESSIONS_E2E:'1', CLIENT_SESSIONS_SHELL:'/bin/sh'}
for (const name of ['CLAUDE','CODEX','GROK']) {
  env['CLIENT_SESSIONS_'+name]=name==='CLAUDE'?join(project,'test','stub-claude.sh'):stub
  env['CLIENT_SESSIONS_'+name+'_DIR']=join(scratch,name)
}
const app = await electron.launch({executablePath:process.env.TEST_MOTHERSHIP || electronPath,args:process.env.TEST_MOTHERSHIP?[]:[project],env})
const win = await app.firstWindow()
win.setDefaultTimeout(7000)
const shot = name => win.screenshot({path:join(shots,'workspace-'+name+'.png')})
const button = (name,scope=win) => scope.getByRole('button',{name,exact:true})
const dialog = name => win.getByRole('dialog',{name})
const sidebar=win.getByRole('navigation')
const list = () => win.evaluate(()=>window.api.sessions())
try {
  await win.setViewportSize({width:1320,height:810})
  await win.getByRole('main',{name:'Start'}).waitFor()
  await button('Accounts',sidebar).waitFor()
  await shot('home')
  await win.getByText('Next · Claude · Studio',{exact:true}).waitFor()
  await button('Solace',sidebar).click()
  await sidebar.getByRole('button',{name:/^Folders/}).click()
  await button('New session in Solace › Video 4',sidebar).click()
  await win.locator('.terminal-box .xterm-rows').filter({hasText:'stub claude'}).waitFor()
  const automatic=(await list())[0]
  assert.equal(automatic.profileId,backup)
  await win.evaluate(id=>window.api.close(id),automatic.id)
  await win.getByRole('main',{name:'Start'}).waitFor()
  await button('Accounts',sidebar).click()
  const accounts=dialog('Accounts')
  await accounts.waitFor()
  await accounts.getByLabel('Use the backup even when its usage is unavailable').check()
  await shot('accounts')
  await button('Add account',accounts).click()
  await accounts.getByLabel('Account name').fill('Cutting room')
  await accounts.getByRole('combobox',{name:'Assistant',exact:true}).selectOption('codex')
  await button('Add & sign in',accounts).click()
  await button('Continue',accounts).click()
  const added=(await win.evaluate(()=>window.api.accounts())).profiles.find(p=>p.label==='Cutting room')
  assert.equal(added.provider,'codex')
  await accounts.getByLabel('Default account').selectOption(added.id)
  await accounts.getByLabel('Weekly threshold').fill('90')
  await button('Save',accounts).click()
  await accounts.waitFor({state:'detached'})
  assert.equal((await win.evaluate(()=>window.api.accounts())).threshold,90)
  await button('New session in Solace › Video 4',sidebar).click()
  await win.locator('.terminal-box .xterm-rows').filter({hasText:'Started codex'}).waitFor()
  assert.equal((await list())[0].profileId,added.id)
  await button('Images').click()
  const gallery=win.getByRole('complementary',{name:'Images'})
  await gallery.locator('.image-tile img').nth(1).waitFor()
  await shot('gallery')
  await button('Preview Cut 01.png',gallery).click()
  const preview=dialog('Image preview')
  await preview.locator('img').waitFor()
  await button('Zoom in',preview).click()
  assert.equal(await button('Fit to window',preview).innerText(),'150%')
  await win.keyboard.press('ArrowRight')
  await preview.getByText('frame.png',{exact:true}).waitFor()
  const frame=preview.getByRole('img',{name:'frame.png',exact:true})
  await win.waitForFunction(()=> {
    const img=document.querySelector('.image-stage img[alt="frame.png"]')
    return img && img.complete && img.naturalWidth>0 && img.getBoundingClientRect().width>200
  }, undefined, {timeout:3500})
  assert.ok(await frame.evaluate(img=>img.complete && img.naturalWidth>0 && img.getBoundingClientRect().width>200))
  await shot('viewer')
  await win.keyboard.press('Escape')
  await preview.waitFor({state:'detached'})
  await button('+ New session in this video').click()
  const next=dialog('New session')
  await button('Grok',next).click()
  await shot('new')
  await button('Start Grok',next).click()
  await win.locator('.terminal-box .xterm-rows').filter({hasText:'Started grok'}).waitFor()
  assert.equal((await list()).length,2)
  await button('+ New session in this video').click()
  await button('Claude',next).click()
  await button('Start Claude',next).click()
  await win.locator('.terminal-box .xterm-rows').filter({hasText:'stub claude'}).waitFor()
  if (!(await win.getByRole('complementary',{name:'Activity'}).count())) await button('Activity').click()
  await win.locator('.terminal-box').click()
  await win.keyboard.type('look')
  await win.keyboard.press('Enter')
  await win.locator('.step-picture img').waitFor()
  await shot('activity')
  await button('Images').click()
  await button('Preview Cut 01.png',gallery).waitFor()
  await copyFile(join(project,'build','icon.png'),join(folder,'Late frame.png'))
  await win.locator('.terminal-box').click()
  await win.keyboard.type('next cut')
  await win.keyboard.press('Enter')
  await button('Preview Late frame.png',gallery).waitFor()
  await button('Activity').click()
  await win.locator('.step-picture img').click()
  await preview.locator('img').waitFor()
  await button('Close preview',preview).click()
  assert.deepEqual((await list()).map(s=>s.provider),['codex','grok','claude'])
  await win.setViewportSize({width:860,height:540})
  await shot('small')
  assert.equal(await win.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false)
  console.log('Workspace passed • automatic 95% switch, isolated sign-in, settings, direct launches, session switching, previews, zoom, navigation and compact layout')
} catch (error) {
  await shot('error')
  throw error
} finally {
  await win.evaluate(async()=>{ for (const s of await window.api.sessions()) await window.api.close(s.id) }).catch(()=>{})
  await app.close().catch(()=>{})
  for (const build of await readdir(join(home,'hosts')).catch(()=>[])) {
    const pid=Number(await readFile(join(home,'hosts',build,'host.pid'),'utf8').catch(()=>0))
    if (pid>0) { try { process.kill(pid,'SIGTERM') } catch {} }
  }
  await rm(scratch,{recursive:true,force:true})
}
