// The window's bridge to the main process: channel names and `window.api`.

import type { Preferences, Profile, Provider } from './profiles'
import type { PictureFolder } from './pictureLinks'
import type { ChatMessage } from './chat'
import type { HistoryEntry, LiveSession, Project, Result, Step } from './types'

export const CH = {
  startSignIn: 'sign-in:start',
  inputSignIn: 'sign-in:input',
  resizeSignIn: 'sign-in:resize',
  cancelSignIn: 'sign-in:cancel',
  signInData: 'sign-in:data',
  signInExit: 'sign-in:exit',
  accounts: 'accounts:list',
  refreshAccounts: 'accounts:refresh',
  accountsChanged: 'accounts:changed',
  addAccount: 'accounts:add',
  removeAccount: 'accounts:remove',
  configure: 'accounts:configure',
  sessions: 'sessions:list',
  sessionsChanged: 'sessions:changed',
  data: 'sessions:data',
  snapshot: 'sessions:snapshot',
  chatHistory: 'conversation:history',
  chatFile: 'conversation:show-file',
  chatInput: 'conversation:input',
  steps: 'sessions:steps',
  step: 'sessions:step',
  pictures: 'images:folder',
  thumb: 'images:thumb',
  preview: 'images:preview',
  create: 'sessions:create',
  input: 'sessions:input',
  relaunch: 'sessions:relaunch',
  restart: 'sessions:restart',
  resize: 'sessions:resize',
  close: 'sessions:close',
  rename: 'sessions:rename',
  selected: 'sessions:selected',
  focus: 'sessions:focus',
  history: 'history:list',
  deleteConversation: 'history:delete',
  pickFolder: 'folders:pick',
  reveal: 'folders:reveal',
  openLink: 'links:open',
  roots: 'roots:get',
  setRoots: 'roots:set',
  projects: 'projects:list',
  hidden: 'clients:hidden',
  setHidden: 'clients:set-hidden',
  createClient: 'clients:create',
  createVideo: 'clients:create-video',
  menu: 'menu:command',
  onTop: 'window:on-top',
  setOnTop: 'window:set-on-top',
  onTopChanged: 'window:on-top-changed'
} as const

/** ⌘1 to ⌘9 show the first nine open sessions. */
export type SessionKey = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
export const SESSION_KEYS: readonly SessionKey[] = [1, 2, 3, 4, 5, 6, 7, 8, 9]

export type MenuCommand =
  | 'new-session'
  | 'new-session-here'
  | 'close-session'
  | 'history'
  | 'settings'
  | 'stop-all'
  | 'restart-all'
  | 'text-bigger'
  | 'text-smaller'
  | 'text-reset'
  | 'next-session'
  | 'prev-session'
  | 'next-needs-you'
  | `session-${SessionKey}`

export interface NewSession {
  readonly profileId?: string
  readonly cwd: string
  /** A conversation to pick up again (`claude --resume`). */
  readonly resume?: string
  /** A name for it; null or left out lets Claude's title name it. */
  readonly name?: string | null
  /** An ended session this one replaces (Resume on it): the new one keeps its #n. */
  readonly replaces?: string
}

export type AccountOptions = Pick<Preferences, 'defaultId' | 'fallbackId' | 'threshold' | 'allowUnreportedBackup'>

export interface Api {
  startSignIn(id: string, attempt: string, cols: number, rows: number): Promise<Result<null>>
  inputSignIn(attempt: string, data: string): void
  resizeSignIn(attempt: string, cols: number, rows: number): void
  cancelSignIn(attempt: string): void
  onSignInData(listener: (attempt: string, data: string) => void): () => void
  onSignInExit(listener: (attempt: string, success: boolean) => void): () => void
  accounts(): Promise<Preferences>
  refreshAccounts(force?: boolean): Promise<Result<null>>
  onAccounts(listener: (preferences: Preferences) => void): () => void
  addAccount(provider: Provider, label: string): Promise<Result<Profile>>
  removeAccount(id: string): Promise<Result<null>>
  configure(settings: AccountOptions): Promise<Result<Preferences>>
  sessions(): Promise<LiveSession[]>
  onSessions(listener: (sessions: LiveSession[]) => void): () => void
  /** Terminal output; `end` counts every character the session ever wrote. */
  onData(listener: (id: string, data: string, end: number) => void): () => void
  /** The output kept for a session (its last part) and the count it ends at. */
  snapshot(id: string): Promise<{ data: string; end: number } | null>
  chatHistory(id: string): Promise<readonly ChatMessage[] | null>
  chatFile(id: string, path: string): Promise<boolean>
  /** Null requests Stop, never a confirmation. */
  chatInput(id: string, thread: string, text: string | null, end: number): Promise<boolean>
  /** What a session did so far, oldest first; null for one started before the app kept this. */
  steps(id: string): Promise<Step[] | null>
  onStep(listener: (id: string, step: Step) => void): () => void
  /** Recent raster images in the selected session's folder. */
  pictures(id: string): Promise<Result<PictureFolder>>
  /** Thumbnail or large viewer image for this session, as a data URL. */
  thumb(id: string, path: string, large?: boolean): Promise<Result<string>>
  /** Quick Look on the original, with the same access checks as the viewer. */
  preview(id: string, path: string): Promise<Result<null>>
  create(session: NewSession): Promise<Result<LiveSession>>
  input(id: string, data: string): void
  /** Starts Claude again in the terminal it left behind when it exited. */
  relaunch(id: string): void
  /** Stops a session and picks its conversation up again on this version of the app; answers the new session. */
  restart(id: string): Promise<Result<LiveSession>>
  resize(id: string, cols: number, rows: number): void
  /** Stops Claude if it runs and removes the session. */
  close(id: string): Promise<void>
  /** Names a conversation, live or past; null goes back to the automatic name. */
  rename(claudeId: string, name: string | null): Promise<void>
  /** The session you are looking at, so the app doesn't notify about it. */
  setSelected(id: string | null): void
  /** A notification was clicked: show this session. */
  onFocus(listener: (id: string) => void): () => void
  history(): Promise<HistoryEntry[]>
  /** Stops the conversation's session if it is open and moves its transcript to the Trash. */
  deleteConversation(claudeId: string, profileId?: string): Promise<Result<null>>
  pickFolder(): Promise<string | null>
  reveal(path: string): void
  /** Opens a web link (http or https) in Brave. */
  openLink(url: string): void
  roots(): Promise<string[]>
  setRoots(roots: readonly string[]): Promise<void>
  /** Every folder of every client under the watched folders, looked up again. */
  projects(): Promise<Project[]>
  /** The folders hidden from the panel as not a project. */
  hidden(): Promise<string[]>
  setHidden(folder: string, hide: boolean): Promise<string[]>
  /** Makes a client folder (in an agency, or not) with its first video; answers the video's folder. */
  createClient(request: { root: string; agency: string | null; client: string; video: string }): Promise<Result<string>>
  /** Makes a video folder in a client; answers its path. */
  createVideo(clientPath: string, name: string): Promise<Result<string>>
  onMenu(listener: (command: MenuCommand) => void): () => void
  /** Whether the window is pinned on top of every other window. */
  onTop(): Promise<boolean>
  setOnTop(on: boolean): Promise<boolean>
  /** Pinned or unpinned from elsewhere (the View menu). */
  onOnTopChanged(listener: (on: boolean) => void): () => void
  /** The path of a file pasted or dropped on the window ('' for one with none, like a screenshot). */
  pathForFile(file: File): string
}
