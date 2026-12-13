import type { IpcRendererEvent } from 'electron'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { CH } from '../shared/api'
import type { Api } from '../shared/api'

function listen<A extends unknown[]>(channel: string, listener: (...args: A) => void): () => void {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]): void => listener(...(args as A))
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.off(channel, handler)
}

const api: Api = {
  startSignIn: (id, attempt, cols, rows) => ipcRenderer.invoke(CH.startSignIn, id, attempt, cols, rows),
  inputSignIn: (attempt, data) => ipcRenderer.send(CH.inputSignIn, attempt, data),
  resizeSignIn: (attempt, cols, rows) => ipcRenderer.send(CH.resizeSignIn, attempt, cols, rows),
  cancelSignIn: (attempt) => ipcRenderer.send(CH.cancelSignIn, attempt),
  onSignInData: (listener) => listen(CH.signInData, listener),
  onSignInExit: (listener) => listen(CH.signInExit, listener),
  accounts: () => ipcRenderer.invoke(CH.accounts),
  refreshAccounts: (force) => ipcRenderer.invoke(CH.refreshAccounts, force),
  onAccounts: (listener) => listen(CH.accountsChanged, listener),
  addAccount: (provider, label) => ipcRenderer.invoke(CH.addAccount, provider, label),
  removeAccount: (id) => ipcRenderer.invoke(CH.removeAccount, id),
  configure: (settings) => ipcRenderer.invoke(CH.configure, settings),
  sessions: () => ipcRenderer.invoke(CH.sessions),
  onSessions: (listener) => listen(CH.sessionsChanged, listener),
  onData: (listener) => listen(CH.data, listener),
  snapshot: (id) => ipcRenderer.invoke(CH.snapshot, id),
  chatHistory: (id) => ipcRenderer.invoke(CH.chatHistory, id),
  chatFile: (id, path) => ipcRenderer.invoke(CH.chatFile, id, path),
  chatInput: (id, thread, text, end) => ipcRenderer.invoke(CH.chatInput, id, thread, text, end),
  steps: (id) => ipcRenderer.invoke(CH.steps, id),
  onStep: (listener) => listen(CH.step, listener),
  pictures: (id) => ipcRenderer.invoke(CH.pictures, id),
  thumb: (id, path, large) => ipcRenderer.invoke(CH.thumb, id, path, large),
  preview: (id, path) => ipcRenderer.invoke(CH.preview, id, path),
  create: (session) => ipcRenderer.invoke(CH.create, session),
  input: (id, data) => ipcRenderer.send(CH.input, id, data),
  relaunch: (id) => ipcRenderer.send(CH.relaunch, id),
  restart: (id) => ipcRenderer.invoke(CH.restart, id),
  resize: (id, cols, rows) => ipcRenderer.send(CH.resize, id, cols, rows),
  close: (id) => ipcRenderer.invoke(CH.close, id),
  rename: (claudeId, name) => ipcRenderer.invoke(CH.rename, claudeId, name),
  setSelected: (id) => ipcRenderer.send(CH.selected, id),
  onFocus: (listener) => listen(CH.focus, listener),
  history: () => ipcRenderer.invoke(CH.history),
  deleteConversation: (claudeId, profileId) => ipcRenderer.invoke(CH.deleteConversation, claudeId, profileId),
  pickFolder: () => ipcRenderer.invoke(CH.pickFolder),
  reveal: (path) => ipcRenderer.send(CH.reveal, path),
  openLink: (url) => ipcRenderer.send(CH.openLink, url),
  roots: () => ipcRenderer.invoke(CH.roots),
  setRoots: (roots) => ipcRenderer.invoke(CH.setRoots, roots),
  projects: () => ipcRenderer.invoke(CH.projects),
  hidden: () => ipcRenderer.invoke(CH.hidden),
  setHidden: (clientPath, hide) => ipcRenderer.invoke(CH.setHidden, clientPath, hide),
  createClient: (request) => ipcRenderer.invoke(CH.createClient, request),
  createVideo: (clientPath, name) => ipcRenderer.invoke(CH.createVideo, clientPath, name),
  onMenu: (listener) => listen(CH.menu, listener),
  onTop: () => ipcRenderer.invoke(CH.onTop),
  setOnTop: (on) => ipcRenderer.invoke(CH.setOnTop, on),
  onOnTopChanged: (listener) => listen(CH.onTopChanged, listener),
  pathForFile: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('api', api)
