// Run with npm run build && node test/e2e/chat.mjs. No live account or network.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron as electron } from 'playwright-core'

const project = join(import.meta.dirname, '../..')
const scratch = await mkdtemp(join(tmpdir(), 'chat-'))
const home = join(scratch,'home')
const root = join(scratch,'Clients')
const folder = join(root,'Solace','Video 4')
const profile = join(scratch,'codex')
const shots = join(project,'.e2e-tmp')
const stub = join(scratch,'assistant.cjs')
for (const path of [folder,home,profile,shots]) await mkdir(path,{recursive:true})
await copyFile(join(project,'build','icon.png'),join(folder,'Review frame.png'))
await writeFile(join(home,'config.json'), JSON.stringify({ roots:[root] }))
await writeFile(join(home,'profiles.json'), JSON.stringify({ profiles:[], defaultId:'codex', threshold:95, fallbackId:null }))
await writeFile(join(profile,'fixture'),'')
const code = await readFile(join(import.meta.dirname, 'chat-assistant.cjs'),'utf8')
await writeFile(stub, '#!' + process.execPath + '\n' + code, {mode:0o700})
const thread = {id:'a65ac678-2259-4b51-a560-0650e6fa3179',name:'Audio review',cwd:folder,preview:'The preview is offline.',updatedAt:100}
const user = text => ({type:'userMessage',content:[{type:'text',text}]})
const answer = text => ({type:'agentMessage',phase:'final_answer',text})
const items = [
  user('The preview is offline.'),
  answer('I brought the preview back online. You can leave the review window open.'),
  user('The audio overlaps in a few places. Can you fix that?'),
  {type:'agentMessage',phase:'commentary',text:'I’ll check the voice-over and the timeline first.'},
  {type:'commandExecution',command:'/bin/zsh -lc "ffprobe narration.wav"',status:'completed',aggregatedOutput:'never display this'},
  {type:'commandExecution',command:'no raw tools here'},
  {type:'reasoning',text:'no hidden notes here'},
  {type:'subAgentActivity',kind:'completed'},
  {type:'fileChange',status:'completed',changes:['narration.ts','timing.ts','tracks.ts','fade.ts','audio.test.ts']
    .map((file,i)=>({path:'src/audio/'+file,kind:{type:'update'},diff:'@@ -1 +1 @@\n-old track\n+new track\n'+'+sync audio\n'.repeat(i)}))},
  answer('I fixed the audio overlap in [AnimationsOnly](http://localhost:3076/AnimationsOnly).\n\nThe reel now uses **one continuous narration track** across all 44 animations. I checked playback through the transitions.\n\nHere’s the [first frame](Review%20frame.png) and the [review notes](Review%20notes.md).')
].map((item,i)=>({turnId:i<2?'earlier':'test',item:{...item,id:String(i+1)},
  startedAtMs:Date.UTC(2026,11,12,21,12)+i*8000}))
const dataFile = join(profile,'thread.json')
await writeFile(dataFile, JSON.stringify({thread,items}))
const env = { ...process.env, CLIENT_SESSIONS_HOME:home, CLIENT_SESSIONS_E2E:'1', CLIENT_SESSIONS_SHELL:'/bin/sh' }
for (const name of ['CLAUDE','CODEX','GROK']) {
  env['CLIENT_SESSIONS_'+name] = stub
  env['CLIENT_SESSIONS_'+name+'_DIR'] = name==='CODEX'?profile:join(scratch,name)
}
// Optional upgrade check. Start a real earlier release against the same disposable profile.
async function startEarlier(bundle) {
  const contents = join(bundle,'Contents')
  const process = spawn(join(contents,'Frameworks/Mothership Helper.app/Contents/MacOS/Mothership Helper'),
    [join(contents,'Resources/app.asar/out/main/host.js')],
    {env:{...env, ELECTRON_RUN_AS_NODE:'1',CLIENT_SESSIONS_BUILD:''}})
  try {
    for (let n=0;n<60;n++) {
      await sleep(100)
      const peer=connect(join(home,'host.sock'))
      if (!await once(peer,'connect').then(()=>true,()=>false)) continue
      peer.setTimeout(5000,()=>peer.destroy())
      const lines=createInterface({input:peer})
      const request={cwd:folder,resume:thread.id,name:thread.name,provider:'codex',profileId:'codex'}
      peer.write(JSON.stringify({method:'start',seq:1,request})+'\n')
      for await (const line of lines) {
        const reply=JSON.parse(line)
        if (reply.seq!==1) continue
        peer.end()
        assert.equal(reply.ok,true)
        return process
      }
      break
    }
    throw new Error('The earlier version did not start a test session')
  } catch(error) {
    process.kill()
    throw error
  }
}
const earlier = process.env.OLD_APP && await startEarlier(process.env.OLD_APP)
const app = await electron.launch({executablePath:process.env.TEST_MOTHERSHIP || electronPath,args:process.env.TEST_MOTHERSHIP?[]:[project],env})
const win = await app.firstWindow()
win.setDefaultTimeout(7000)
const errors = []
win.on('pageerror',error => errors.push(error.message))
const shot = name => win.screenshot({path:join(shots,'chat-'+name+'.png')})
const button = name => win.getByRole('button',{name,exact:true})
const input = win.getByRole('textbox',{name:'Message Codex'})
const log = win.getByRole('log',{name:'Conversation'})
const zoom = command=>app.evaluate(({BrowserWindow},value)=>BrowserWindow.getAllWindows()[0].webContents.send('menu:command',value),command)
const open = async (resume, name) => {
  const result = await win.evaluate(request=>window.api.create(request),{cwd:folder,resume,name,profileId:'codex'})
  assert.equal(result.ok,true)
  await win.locator('.session-row').filter({hasText:name}).first().click()
  return result.value
}
try {
  await win.setViewportSize({width:1400,height:880})
  await win.getByRole('main',{name:'Start'}).waitFor()
  let first
  if (earlier) {
    await win.locator('.session-row').filter({hasText:thread.name}).first().click()
    await log.getByText('one continuous narration track',{exact:true}).waitFor()
    assert.equal(await input.count(),0)
    await shot('previous')
    await button('Use Terminal').click()
    await win.locator('.terminal-box .xterm-rows').waitFor()
    await button('Chat').click()
    win.once('dialog',dialog=>void dialog.accept())
    await button('Restart to update').click()
    await input.waitFor()
    first=await win.evaluate(async()=>(await window.api.sessions()).find(s=>!s.stale))
    assert.equal(first.claudeId,thread.id)
    console.log('Existing Chat passed • previous version, history, Terminal access and restart')
  } else first = await open(thread.id,'Audio review')
  await win.locator('.terminal-box .xterm-rows').waitFor({state:'attached'})
  await input.waitFor({timeout:4200})
  await log.getByText('one continuous narration track',{exact:true}).waitFor()
  assert.equal(await win.locator('.terminal-box').isVisible(),false)
  assert.equal(await win.getByRole('complementary',{name:'Activity'}).isVisible(),false)
  assert.doesNotMatch(await log.innerText(),/tool calls|shortcuts|raw tools|hidden notes|localhost|http:|[*]{2}/)
  assert.equal(await log.getByRole('link',{name:'AnimationsOnly'}).getAttribute('href'),'http://localhost:3076/AnimationsOnly')
  assert.match(await log.locator('.chat-file').getAttribute('title'),/Show in Finder.*Review notes.md/)
  assert.equal(await button('Send').isDisabled(),true)
  await input.fill('Can you check it once more?')
  await shot('review')
  const work=log.locator('.work-toggle').last()
  await work.click()
  await log.getByText('Ran ffprobe').waitFor()
  assert.doesNotMatch(await log.innerText(),/raw tools|hidden notes|never display this/)
  await shot('steps')
  await work.click()
  await button('Show 2 more files').click()
  await log.getByText('audio.test.ts',{exact:false}).waitFor()
  await button('View changes').click()
  await log.locator('.change-preview').first().waitFor()
  await shot('changes')
  await button('Hide changes').click()
  await button('Show fewer files').click()
  await win.locator('.composer input[type=file]').setInputFiles(join(folder,'Review frame.png'))
  await button('Remove Review frame.png').click()
  assert.equal(await input.inputValue(),'Can you check it once more?')
  await log.getByText('first frame',{exact:true}).click()
  const preview = win.getByRole('dialog',{name:'Image preview'})
  await preview.locator('img').waitFor()
  await win.keyboard.press('Escape')
  await preview.waitFor({state:'detached'})
  await zoom('text-bigger')
  await win.waitForFunction(()=>getComputedStyle(document.querySelector('.chat')).fontSize==='17px')
  await button('Terminal').click()
  await win.locator('.terminal-box').getByText('3 tool calls',{exact:false}).first().waitFor()
  const terminalSize=()=>win.locator('.xterm-rows').first().evaluate(el=>getComputedStyle(el).fontSize)
  assert.equal(await terminalSize(),'13px','Chat zoom must not change the terminal')
  await zoom('text-bigger')
  await win.waitForFunction(()=>getComputedStyle(document.querySelector('.xterm-rows')).fontSize==='14px')
  await button('Chat').click()
  await win.waitForFunction(()=>getComputedStyle(document.querySelector('.chat')).fontSize==='17px')
  await zoom('text-reset')
  assert.equal(await input.inputValue(),'Can you check it once more?')
  await input.press('End')
  await input.press('Shift+Enter')
  await win.keyboard.insertText('Especially the intro.')
  await button('Send').click()
  await button('Stop').waitFor()
  await log.locator('.live-work').getByText(/intro against the narration/).waitFor()
  await log.getByText('Running ffmpeg').waitFor()
  assert.doesNotMatch(await log.innerText(),/never display this|private notes/)
  await shot('working')
  await win.setViewportSize({width:1980,height:1230})
  for(let n=0;n<8;n++) await zoom('text-bigger')
  await win.waitForFunction(()=>getComputedStyle(document.querySelector('.chat')).fontSize==='24px')
  await win.waitForFunction(()=>{
    const status=document.querySelector('.reply-progress')?.getBoundingClientRect()
    const composer=document.querySelector('.composer').getBoundingClientRect()
    return status && status.top>0 && status.bottom<composer.top
  },undefined,{timeout:1800})
  await shot('large')
  await log.evaluate(el=>{el.scrollTop=0})
  await button('↓ Latest message').waitFor()
  await zoom('text-reset')
  await win.setViewportSize({width:1400,height:880})
  await win.waitForFunction(()=>getComputedStyle(document.querySelector('.chat')).fontSize==='16px')
  assert.equal(await log.evaluate(el=>el.scrollTop),0,'Reading an earlier message should suspend following')
  await button('↓ Latest message').click()
  await log.getByText(/It plays cleanly/).waitFor()
  await log.locator('.live-work').waitFor({state:'detached'})
  assert.doesNotMatch(await log.innerText(),/intro against the narration/)
  await log.locator('.work-toggle').last().click()
  await log.getByText('Ran ffmpeg').waitFor()
  await log.locator('.work-toggle').last().click()
  const turns=JSON.parse(await readFile(dataFile,'utf8')).items
  assert.equal(turns[items.length].item.content[0].text,'Can you check it once more?\nEspecially the intro.')
  assert.equal(await log.getByText(/Especially the intro/).count(),1)
  await input.fill('Draft for this video')
  const second = await open(undefined,'Another edit')
  await input.waitFor()
  assert.equal(await input.inputValue(),'')
  assert.equal(await log.getByText(/overlap/).count(),0)
  await shot('empty')
  assert.equal(await win.evaluate(id=>window.api.chatHistory(id),first.id),null)
  await win.evaluate(id=>window.api.close(id),second.id)
  await win.locator('.session-row').filter({hasText:'Audio review'}).first().click()
  await input.waitFor()
  assert.equal(await input.inputValue(),'Draft for this video')
  await input.fill('Keep working')
  await input.press('Enter')
  await button('Stop').click()
  await log.getByText('Stopped the review.').waitFor()
  await button('Send').waitFor()
  await input.fill('Ask first')
  await input.press('Enter')
  await button('Stop').waitFor()
  await input.fill('This draft is for later')
  await win.locator('.terminal-box').getByText(/Allow this change/).first().waitFor()
  assert.equal(await input.isVisible(),false)
  assert.equal(await win.evaluate(()=>document.activeElement.closest('.terminal-box')!==null),false)
  assert.equal(await win.evaluate(async ({id,claudeId})=>{
    const {end}=await window.api.snapshot(id)
    return window.api.chatInput(id,claudeId,'yes',end)
  },first),false)
  await win.locator('.terminal-box').click()
  await win.keyboard.press('n')
  await log.getByText('I left the file alone.').waitFor()
  assert.equal(await input.inputValue(),'This draft is for later')
  await win.setViewportSize({width:860,height:520})
  await input.fill('This is a long draft. '.repeat(45))
  await button('Activity').click()
  await win.getByRole('complementary',{name:'Activity'}).waitFor()
  await shot('activity')
  await button('Activity').click()
  await button('Images').click()
  await button('Preview Review frame.png').waitFor()
  await button('Images').click()
  await input.fill('What should I check next?')
  await win.waitForFunction(()=> {
    const log=document.querySelector('[role=log]')
    return log && log.scrollHeight-log.clientHeight-log.scrollTop<5
  },undefined,{timeout:1800})
  await shot('small')
  assert.equal(await win.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  const bounds=await button('Send').boundingBox()
  assert.ok(bounds && bounds.y+bounds.height<=520 && bounds.x+bounds.width<=860)
  assert.deepEqual(errors,[])
  console.log('Chat passed • inline live work, summaries, file changes, separate zoom, history, links, images, drafts, multiline send, Stop, permission handoff and compact layout')
} catch (error) {
  await shot('error')
  throw error
} finally {
  await win.evaluate(async()=>{for (const s of await window.api.sessions()) await window.api.close(s.id)}).catch(()=>{})
  await app.close().catch(()=>{})
  if (earlier && earlier.exitCode===null) earlier.kill()
  for (const build of await readdir(join(home,'hosts')).catch(()=>[])) {
    const pid=Number(await readFile(join(home,'hosts',build,'host.pid'),'utf8').catch(()=>0))
    if (pid>0) { try { process.kill(pid,'SIGTERM') } catch {} }
  }
  await rm(scratch,{recursive:true,force:true})
}
