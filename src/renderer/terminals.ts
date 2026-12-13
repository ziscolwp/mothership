// One xterm per session, kept while the session lives so switching sessions never loses output.
// The main process numbers every character a session writes (`end`); a terminal remembers how far
// it has shown, so the snapshot it starts from and the live output never overlap or leave a gap.

import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { picturePath } from '../shared/pictureLinks'
import { openImage } from './imageBridge'
import { terminalImages } from './imageLinks'
import { pasteFor } from './paste'
import { SENDS, terminalKey } from './keys'
import type { Provider } from '../shared/profiles'
import { chatReady } from './chat/prompt'
import { forgetChat } from './chat/memory'

interface Entry {
  readonly term: Terminal
  readonly fit: FitAddon
  readonly host: HTMLDivElement
  end: number
  parsed: number
  ready: boolean
  pending: { data: string; end: number }[]
}

const THEME = {
  background: '#19191b',
  foreground: '#e9e8e6',
  cursor: '#e9e8e6',
  selectionBackground: '#3a4a6b',
  black: '#1c1c20',
  brightBlack: '#5c5c66'
}

/** Terminal text size, the same in every session: ⌘+ / ⌘- / ⌘0, kept between launches. */
const DEFAULT_SIZE = 13
const MIN_SIZE = 9
const MAX_SIZE = 28
const SIZE_KEY = 'terminal-text-size'

function savedSize(): number {
  try {
    const n = Number(localStorage.getItem(SIZE_KEY))
    return Number.isFinite(n) && n >= MIN_SIZE && n <= MAX_SIZE ? n : DEFAULT_SIZE
  } catch {
    return DEFAULT_SIZE
  }
}
let fontSize = savedSize()

const entries = new Map<string, Entry>()
let listening = false

function write(e: Entry, data: string, end: number): void {
  if (end <= e.end) return
  const start = end - data.length
  e.term.write(start >= e.end ? data : data.slice(e.end - start), () => { e.parsed = end })
  e.end = end
}

function listen(): void {
  if (listening) return
  listening = true
  window.api.onData((id, data, end) => {
    const e = entries.get(id)
    if (!e) return
    if (e.ready) write(e, data, end)
    else e.pending.push({ data, end })
  })
}

function fitNow(id: string, e: Entry): void {
  if (!e.host.isConnected || e.host.clientWidth === 0) return
  e.fit.fit()
  window.api.resize(id, e.term.cols, e.term.rows)
}

function create(id: string, container: HTMLElement): Entry {
  const host = document.createElement('div')
  host.className = 'terminal-host'
  container.appendChild(host)
  const term = new Terminal({
    theme: THEME,
    fontFamily: '"SF Mono", Menlo, Monaco, monospace',
    fontSize,
    lineHeight: 1.3,
    cursorBlink: true,
    scrollback: 10_000,
    macOptionIsMeta: true,
    // OSC 8 links to local pictures stay here. Web URLs still open in Brave.
    linkHandler: { activate: (_e, url) => {
      const path = picturePath(url)
      if (path) openImage(id, path)
      else window.api.openLink(url)
    } }
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  // Plain URLs (a server's http://localhost:…) are clickable too, and open in Brave.
  term.loadAddon(new WebLinksAddon((_e, url) => window.api.openLink(url)))
  term.registerLinkProvider({
    provideLinks(y, answer) {
      const found = terminalImages(y, term.cols, (row) => term.buffer.active.getLine(row))
      answer(found.map(({ path, range }) => ({ text: path, range, activate: () => openImage(id, path) })))
    }
  })
  term.open(host)
  const e: Entry = { term, fit, host, end: 0, parsed: 0, ready: false, pending: [] }
  term.onData((data) => window.api.input(id, data))
  // A paste (⌘V, Edit › Paste, right-click › Paste) or a drop of files or an image: see pasteFor.
  // Caught before xterm, which would paste only the text (a file's name, or nothing for an image).
  const take = (ev: ClipboardEvent | DragEvent, data: DataTransfer | null, from: 'clipboard' | 'drop'): void => {
    const files = [...(data?.files ?? [])]
    const action = pasteFor(files, (i) => window.api.pathForFile(files[i] as File), from)
    if (!action) return
    ev.preventDefault()
    ev.stopPropagation()
    if ('paste' in action) term.paste(action.paste)
    else window.api.input(id, action.input)
    term.focus()
  }
  host.addEventListener('paste', (ev) => take(ev, ev.clipboardData, 'clipboard'), true)
  host.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return
    ev.preventDefault()
    ev.dataTransfer.dropEffect = 'copy'
  })
  host.addEventListener('drop', (ev) => take(ev, ev.dataTransfer, 'drop'))
  // Right-click › Paste goes to the focused element: the terminal.
  host.addEventListener('contextmenu', () => term.focus())
  term.attachCustomKeyEventHandler((ev) => {
    const does = terminalKey(ev, term.hasSelection())
    if (does === 'copy') void navigator.clipboard.writeText(term.getSelection())
    // A Mac editing key (⌘⌫, ⌘Enter, Shift+Enter, ⌘← / ⌘→): the app sends what Claude's prompt
    // understands, and keeps the key from also arriving as itself.
    if (does === 'drop' || does in SENDS) ev.preventDefault()
    if (does in SENDS) window.api.input(id, SENDS[does as keyof typeof SENDS])
    // Only what is for Claude goes on to xterm; the menu's keys are left for the menu (⌘V pastes through it).
    return does === 'terminal'
  })
  entries.set(id, e)
  void window.api.snapshot(id).then((snap) => {
    if (snap) {
      term.write(snap.data, () => { e.parsed = snap.end })
      e.end = snap.end
    }
    e.ready = true
    for (const p of e.pending) write(e, p.data, p.end)
    e.pending = []
  })
  return e
}

/** Shows the session's terminal in `container` (creating it the first time) and focuses it. */
export function attach(id: string, container: HTMLElement): () => void {
  listen()
  const e = entries.get(id) ?? create(id, container)
  if (e.host.parentElement !== container) container.appendChild(e.host)
  const observer = new ResizeObserver(() => fitNow(id, e))
  observer.observe(container)
  requestAnimationFrame(() => {
    if (e.host.parentElement !== container) return
    fitNow(id, e)
    if (!container.inert) e.term.focus()
  })
  return () => {
    observer.disconnect()
    e.host.remove()
  }
}

/** Puts the keyboard in a session's terminal. */
export function focusTerminal(id: string): void {
  entries.get(id)?.term.focus()
}

/** Recheck just before sending, even if a redraw has not reached React yet. */
export function promptReady(id: string, provider: Provider): boolean {
  const entry = entries.get(id)
  if (!entry?.ready) return false
  const term = entry.term
  const { baseY, cursorY, cursorX } = term.buffer.active
  const row = term.buffer.active.getLine(baseY + cursorY)
  if (!row || row.isWrapped) return false
  const dim = row.getCell(cursorX + 1)?.isDim()
  return chatReady(provider, row.translateToString(true), cursorX, term.modes.bracketedPasteMode, !!dim)
}

/** The host refuses a paste if a redraw arrives between this check and the write. */
export function promptVersion(id: string): number {
  return entries.get(id)?.parsed ?? -1
}

export function watchPrompt(id: string, provider: Provider, report: (ready: boolean) => void): () => void {
  const check = (): void => report(promptReady(id, provider))
  const watch = entries.get(id)?.term.onWriteParsed(check)
  check()
  return () => watch?.dispose()
}

/** Makes every terminal's text bigger (+1), smaller (-1) or back to its usual size (0). */
export function zoomTerminals(step: 1 | -1 | 0): void {
  fontSize = step === 0 ? DEFAULT_SIZE : Math.min(MAX_SIZE, Math.max(MIN_SIZE, fontSize + step))
  try {
    localStorage.setItem(SIZE_KEY, String(fontSize))
  } catch {
    // Not kept this time; the size still changes.
  }
  for (const [id, e] of entries) {
    e.term.options.fontSize = fontSize
    fitNow(id, e)
  }
}

/** The session is gone: its terminal goes too. */
export function dispose(id: string): void {
  forgetChat(id)
  entries.get(id)?.term.dispose()
  entries.delete(id)
}

export function knownTerminals(): string[] {
  return [...entries.keys()]
}
