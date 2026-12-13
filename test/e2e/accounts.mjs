// Only disposable logins. The screenshot content and quota readings are fictional.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron as electron } from 'playwright-core'

const project = join(import.meta.dirname,'../..')
const scratch = await mkdtemp(join(tmpdir(),'ms-accounts-'))
const home = join(scratch,'app')
const clients = join(scratch,'Clients')
const folder = join(clients,'Solace','Video 4')
const shots = join(project,'.e2e-tmp')
const extra = '5f1a7361-9e4a-4378-ad81-d23737fb5d32'
const codexHome = join(scratch,'codex')
const claudeHome = join(scratch,'claude')
const secondHome = join(home,'claude',extra)
const stub = join(scratch,'assistant.cjs')
for (const dir of [folder,shots,codexHome,claudeHome,secondHome,join(scratch,'grok')]) await mkdir(dir,{recursive:true})
const json = (path,data) => writeFile(path,JSON.stringify(data))
await json(join(home,'config.json'),{roots:[clients]})
const saved = join(home,'profiles.json')
const resetsAt = Math.floor(Date.now()/1000)+86400*3
await json(saved,{profiles:[{id:extra,provider:'claude',label:'Studio'}],defaultId:'codex',threshold:95})
await json(join(claudeHome,'demo'),{email:'alex@studio.example',plan:'max',used:43})
await json(join(secondHome,'demo'),{email:'alex@personal.example',plan:'pro',used:96})
const codex = data => json(join(codexHome,'demo'),data)
await codex({email:'editor@studio.example',plan:'pro_lite',used:10})
await writeFile(stub,`#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const [cmd,option] = process.argv.slice(2)
const place = cmd==='app-server'||cmd==='login'?process.env.CODEX_HOME:process.env.CLAUDE_CONFIG_DIR
const file = path.join(place||'.','demo')
const data = fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{}
const {email,plan,used} = data
const log = value => console.log(JSON.stringify(value))
if (cmd==='auth' && option==='status') {
  log({loggedIn:!!email,email,subscriptionType:plan,authMethod:'claude.ai'})
  process.exitCode=email?0:1
} else if (cmd==='--safe-mode' && option==='/usage') {
  if (typeof used==='number') {
    const reset = new Date(Date.now()+86400000*2).toLocaleDateString('en-US',{month:'short',day:'numeric'})
    console.log('Current week (all models) '+used+'% used Resets '+reset+' at 8:30am')
  }
} else if (cmd==='login' || cmd==='auth') {
  fs.writeFileSync(file, JSON.stringify({email:'billing@studio.example',plan:'plus',used:0}))
} else if(cmd==='app-server'){
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {method,id}=JSON.parse(line)
    if (!id) return
    const account = email?{type:'chatgpt',email,planType:plan}:null
    const rateLimits = {primary:{windowDurationMins:300,usedPercent:2,resetsAt:Math.floor(Date.now()/1000)+7200},
      secondary:{windowDurationMins:10080,usedPercent:used,resetsAt:${resetsAt}}}
    log({id,result:method==='account/read'?{account}:method==='account/rateLimits/read'?{rateLimits}:{data:[]}})
  })
} else if(cmd==='usage') process.exitCode=1
else {console.log('Demo workspace'); process.stdin.resume()}
`,{mode:0o700})
const env = {...process.env,CLIENT_SESSIONS_HOME:home,CLIENT_SESSIONS_E2E:'1',CLIENT_SESSIONS_SHELL:'/bin/sh'}
for (const p of ['CLAUDE','CODEX','GROK']) {
  env['CLIENT_SESSIONS_'+p]=stub
  env['CLIENT_SESSIONS_'+p+'_DIR']=join(scratch,p.toLowerCase())
}
const app = await electron.launch({executablePath:process.env.TEST_MOTHERSHIP || electronPath,args:process.env.TEST_MOTHERSHIP?[]:[project],env})
const win = await app.firstWindow()
win.setDefaultTimeout(8500)
const errors=[]
win.on('pageerror',e=>errors.push(e.message))
const button = (name,scope=win) => scope.getByRole('button',{name,exact:true})
const modal = win.getByRole('dialog',{name:'Accounts'})
const row = text => modal.locator('.account-row').filter({hasText:text})
const byText = (text,scope=modal)=>scope.getByText(text,{exact:true})
const shot = name => win.screenshot({path:join(shots,'account-'+name+'.png')})
const sidebar = win.getByRole('navigation')
const open = async()=>{await button('Accounts',sidebar).click(); await modal.waitFor()}
const refresh = async()=>{await button('Refresh',modal).click();await button('Refresh',modal).waitFor()}
const codexRow=row('editor@studio.example')
const claudeRow=row('alex@personal.example')
try{
  await win.setViewportSize({width:1320,height:850})
  await open()
  await byText('3 signed in').waitFor()
  await byText('43% used',row('alex@studio.example')).waitFor()
  await byText('96% used',claudeRow).waitFor()
  await byText('Default',codexRow).waitFor()
  await byText('Pro Lite',codexRow).waitFor()
  await byText('10% used',codexRow).waitFor()
  await byText('2% used',codexRow).waitFor()
  assert.equal(await byText('This session').count(),0)
  await shot('overview')
  await button('Cancel',modal).click()
  await button('Solace',sidebar).click()
  await sidebar.getByRole('button',{name:/^Folders/}).click()
  await button('New session in Solace › Video 4',sidebar).click()
  await win.locator('.session-account').filter({hasText:'editor@studio.example'}).waitFor()
  await open()
  await byText('This session',codexRow).waitFor()
  await button('Set default',claudeRow).click()
  await button('Save',modal).click()
  await open()
  await byText('This session',codexRow).waitFor()
  await byText('Default',claudeRow).waitFor()
  await shot('active')
  await codex({email:'editor@studio.example',plan:'pro_lite',used:57})
  await refresh()
  await byText('57% used',codexRow).waitFor()
  await button('Add Codex',modal).click()
  assert.equal(await modal.getByRole('combobox',{name:'Assistant',exact:true}).inputValue(),'codex')
  await modal.getByLabel('Account name').fill('Freelance')
  await button('Add & sign in').click()
  await button('Continue').click()
  await byText('4 signed in').waitFor()
  await byText('0% used',row('billing@studio.example')).waitFor()
  await byText('This session',codexRow).waitFor()
  assert.equal(await modal.getByLabel('Default account').inputValue(),extra)
  await shot('added')
  await win.setViewportSize({width:860,height:520})
  await shot('compact')
  assert.equal(await modal.evaluate(el=>el.scrollWidth>el.clientWidth || el.getBoundingClientRect().height>innerHeight),false)
  assert.ok((await button('Save',modal).boundingBox()).y<490)
  await button('Cancel',modal).click()
  await button('+ New session in this video').click()
  const picker=win.getByRole('dialog',{name:'New session'})
  await button('Codex',picker).click()
  const options=await picker.getByRole('combobox',{name:'Account',exact:true}).textContent()
  assert.ok(options.includes('editor@studio.example') && options.includes('billing@studio.example'))
  await shot('picker')
  await win.keyboard.press('Escape')
  await open()
  await codex({})
  await refresh()
  await byText('3 signed in').waitFor()
  assert.equal(await codexRow.count(),0)
  await byText('Signed out').first().waitFor()
  assert.equal((await readFile(saved,'utf8')).includes('@'),false)
  assert.deepEqual(errors,[])
  console.log('Passed account checks, window separation, live versus default identity, refresh, extra login, zero usage, compact view and logout.')
} catch (error) {
  await shot('error')
  throw error
} finally {
  await win.evaluate(async()=>{for(const s of await window.api.sessions()) await window.api.close(s.id)}).catch(()=>{})
  await app.close().catch(()=>{})
  for(const build of await readdir(join(home,'hosts')).catch(()=>[])) {
    const pid=Number(await readFile(join(home,'hosts',build,'host.pid'),'utf8').catch(()=>0))
    if(pid>0) {try { process.kill(pid,'SIGTERM') } catch {}}
  }
  await rm(scratch,{recursive:true,force:true})
}
