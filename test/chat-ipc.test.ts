import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { shell } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { CH } from '../src/shared/api'
import { chatHandlers } from '../src/main/chatHandlers'
import type { LiveSession } from '../src/shared/types'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({
  shell: { showItemInFolder: vi.fn() },
  app: { isPackaged:true, getAppPath:()=>'/app' },
  BrowserWindow: { fromWebContents:(sender:unknown)=>({webContents:sender}) },
  ipcMain:{handle:(name:string, fn:(...args:unknown[])=>unknown) => handlers.set(name,fn)}
}))

describe('Chat IPC',()=>{
  it('sends one paste for the selected assistant, never to another window, thread, permission or shell',async()=>{
    const send = vi.fn(async () => true)
    const sender = {isDestroyed:()=>false,mainFrame:{url:'file:///app/out/renderer/index.html'}}
    const event = {sender,senderFrame:sender.mainFrame}
    const session = {id:'one', provider:'codex', state:'ready', linked:false, cwd:'/edit',
      claudeId:'c2c75a93-4fbc-432b-ac02-095852311307'} as LiveSession
    let selected = session
    chatHandlers('/workspace', () => selected, () => sender, send)
    const input = (...args: unknown[]) => handlers.get(CH.chatInput)!(...args,83)
    const history = handlers.get(CH.chatHistory)!
    expect(await input(event,session.id,session.claudeId,'Hello')).toBe(true)
    expect(send).toHaveBeenCalledWith(session.id,session.claudeId,'Hello',83)
    expect(input({sender:{}},session.id,session.claudeId,'Hello')).toBe(false)
    expect(input({sender,senderFrame:{...sender.mainFrame}},session.id,session.claudeId,'Hello')).toBe(false)
    expect(input(event,'two',session.claudeId,'Hello')).toBe(false)
    expect(input(event,session.id,'different','Hello')).toBe(false)
    expect(input(event,session.id,session.claudeId,'\x1b')).toBe(false)
    expect(await history(event, session.id)).toEqual([])
    expect(await history({sender,senderFrame:null},session.id)).toBeNull()
    expect(await history({sender:{}},session.id)).toBeNull()
    expect(await history(event,'other')).toBeNull()
    const slow = history(event,session.id)
    selected={...session,claudeId:'different'}
    expect(await slow).toBeNull()
    selected={...session,state:'needs-you',wait:'ask'}
    expect(input(event,session.id,session.claudeId,'yes')).toBe(false)
    selected={...session,state:'shell'}
    expect(input(event,session.id,session.claudeId,'yes')).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
  })
})

it('reveals regular files in the selected project only and rechecks identity after I/O',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'chat-file-'))
  try {
    const cwd=join(dir,'edit')
    await mkdir(cwd)
    const file=join(cwd,'Scene.blend')
    await writeFile(file,'test')
    await symlink(file,join(cwd,'alias.blend'))
    await symlink(dir,join(cwd,'linked'))
    const sender={isDestroyed:()=>false,mainFrame:{url:'file:///app/out/renderer/index.html'}}
    const event={sender,senderFrame:sender.mainFrame}
    let selected = {id:'one',cwd,claudeId:'first'} as LiveSession
    chatHandlers(dir,()=>selected,()=>sender,vi.fn())
    const reveal=handlers.get(CH.chatFile)!
    expect(await reveal(event,'one','Scene.blend')).toBe(true)
    expect(shell.showItemInFolder).toHaveBeenCalledWith(file)
    expect(await reveal(event,'two',file)).toBe(false)
    for (const path of ['missing.md','alias.blend','linked/edit/Scene.blend','../file.txt','.env','file:///x','x\n',null]) {
      expect(await reveal(event,'one',path)).toBe(false)
    }
    const slow = reveal(event,'one',file)
    selected={...selected,claudeId:'other'}
    expect(await slow).toBe(false)
    expect(shell.showItemInFolder).toHaveBeenCalledTimes(1)
  } finally {await rm(dir,{recursive:true,force:true})}
})
