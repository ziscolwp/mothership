import { ipcMain, shell } from 'electron'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { CH } from '../shared/api'
import { chatBytes } from '../shared/chatInput'
import type { LiveSession } from '../shared/types'
import { readChat } from './chatHistory'
import { projectPath } from './chat/changes'
import { sameFolder } from './codex'
import { trusted } from './signIn'

/** The sender has no say in which provider, account or path to read from. */
export function chatHandlers(
  home: string, selected: () => LiveSession | undefined, sender: () => unknown,
  send: (id: string, thread: string, text: string | null, end: number) => Promise<boolean>
): void {
  const current = (event: IpcMainInvokeEvent, id: unknown): LiveSession | undefined => {
    if (event.sender !== sender() || !trusted(event) || typeof id !== 'string') return
    const active = selected()
    return active?.id === id ? active : undefined
  }
  const unchanged = (before: LiveSession, after?: LiveSession): boolean =>
    !!after && before.claudeId === after.claudeId && before.profileId === after.profileId &&
    before.provider === after.provider && before.cwd === after.cwd
  ipcMain.handle(CH.chatHistory, async (event, id: unknown) => {
    const before = current(event, id)
    if (!before) return null
    const messages = await readChat(home, before)
    const after = current(event, id)
    return unchanged(before,after) ? messages : null
  })
  // Reveal only. A message cannot launch an application, run a script or select another project.
  ipcMain.handle(CH.chatFile, async (event, id: unknown, input: unknown) => {
    const before = current(event,id)
    if (!before || !isAbsolute(before.cwd) || before.cwd.split('/').some(part=>part.startsWith('.'))) return false
    const path = projectPath(before.cwd,input)
    if (!path) return false
    try {
      let target = before.cwd
      for (const part of path.split('/')) {
        target = join(target,part)
        if ((await lstat(target)).isSymbolicLink()) return false
      }
      if (!(await lstat(target)).isFile() || !sameFolder(target.normalize(),(await realpath(target)).normalize())) return false
      if (!unchanged(before,current(event,id))) return false
      shell.showItemInFolder(target)
      return true
    } catch { return false }
  })
  ipcMain.handle(CH.chatInput, (event, id: unknown, thread: unknown, text: unknown, end: unknown) => {
    const active = current(event, id)
    if (!active || active.claudeId !== thread || typeof end !== 'number' || !Number.isSafeInteger(end)) return false
    if ((text !== null && typeof text !== 'string') || chatBytes(active, text) === null) return false
    return send(active.id, active.claudeId, text, end)
  })
}
