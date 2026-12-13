import { Menu } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { SESSION_KEYS } from '../shared/api'
import type { MenuCommand } from '../shared/api'

export function installMenu(send: (command: MenuCommand) => void, onTop: boolean, toggleOnTop: () => void): void {
  const item = (label: string, accelerator: string, command: MenuCommand): MenuItemConstructorOptions => ({ label, ...(accelerator ? { accelerator } : {}), click: () => send(command) })
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        item('New Session…', 'CmdOrCtrl+N', 'new-session'),
        item('New Session in This Folder', 'CmdOrCtrl+T', 'new-session-here'),
        { type: 'separator' },
        item('Close Session', 'CmdOrCtrl+W', 'close-session'),
        { role: 'close', accelerator: 'Shift+CmdOrCtrl+W' },
        { type: 'separator' },
        item('Restart All Sessions…', '', 'restart-all'),
        item('Stop All Sessions and Quit…', 'Alt+CmdOrCtrl+Q', 'stop-all')
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Session',
      submenu: [
        item('Next Session', 'Control+Tab', 'next-session'),
        item('Previous Session', 'Control+Shift+Tab', 'prev-session'),
        item('Next Session That Needs You', 'CmdOrCtrl+J', 'next-needs-you'),
        { type: 'separator' },
        ...SESSION_KEYS.map((n) => item(`Show Session ${n}`, `CmdOrCtrl+${n}`, `session-${n}`))
      ]
    },
    {
      label: 'View',
      submenu: [
        item('History', 'CmdOrCtrl+Y', 'history'),
        item('Watched Folders…', 'CmdOrCtrl+,', 'settings'),
        { type: 'separator' },
        item('Bigger Text', 'CmdOrCtrl+=', 'text-bigger'),
        // ⌘+ too (shift is part of it on most keyboards); the item above shows in the menu.
        { ...item('Bigger Text', 'CmdOrCtrl+Plus', 'text-bigger'), visible: false, acceleratorWorksWhenHidden: true },
        item('Smaller Text', 'CmdOrCtrl+-', 'text-smaller'),
        item('Actual Size', 'CmdOrCtrl+0', 'text-reset'),
        { type: 'separator' },
        { id: 'on-top', label: 'Keep on Top of All Windows', type: 'checkbox', checked: onTop, accelerator: 'Alt+CmdOrCtrl+P', click: toggleOnTop },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
