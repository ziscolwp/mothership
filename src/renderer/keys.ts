// What a key pressed in a session's terminal does: most go to Claude; a few belong to the app, and
// a few Mac editing keys are turned into what Claude's prompt understands.

interface Pressed {
  readonly type: string
  readonly key: string
  readonly metaKey: boolean
  readonly ctrlKey: boolean
  readonly shiftKey: boolean
}

/** The Mac editing keys the app translates, and what each sends to Claude's prompt. */
export const SENDS = {
  /** Shift+Enter or ⌘Enter: a new line in the prompt (what Option+Enter sends), never "send". */
  newline: '\x1b\r',
  /** ⌘⌫: delete back to the start of the line (Ctrl+U). */
  'delete-line': '\x15',
  /** ⌘←: to the start of the line (Ctrl+A). */
  'line-start': '\x01',
  /** ⌘→: to the end of the line (Ctrl+E). */
  'line-end': '\x05'
} as const

export type EditKey = keyof typeof SENDS

function editKey(ev: Pressed): EditKey | null {
  if (ev.key === 'Enter' && (ev.shiftKey || ev.metaKey)) return 'newline'
  if (!ev.metaKey || ev.ctrlKey) return null
  if (ev.key === 'Backspace') return 'delete-line'
  if (ev.key === 'ArrowLeft') return 'line-start'
  if (ev.key === 'ArrowRight') return 'line-end'
  return null
}

/**
 * terminal: xterm sends it to Claude. menu: left alone, so the app's menu gets it (⌘ shortcuts, and
 * ⌃Tab / ⌃⇧Tab, which xterm would otherwise type into Claude as Tab and Shift+Tab). copy: ⌘C on a
 * selection. An edit key (see SENDS): the app sends its own bytes. drop: the rest of an edit key's
 * press (its keypress and keyup), which xterm would otherwise send on as a plain Enter.
 */
export function terminalKey(ev: Pressed, hasSelection: boolean): 'terminal' | 'menu' | 'copy' | 'drop' | EditKey {
  const edit = editKey(ev)
  if (edit !== null) return ev.type === 'keydown' ? edit : 'drop'
  if (ev.type !== 'keydown') return 'terminal'
  if (ev.metaKey && ev.key === 'c' && hasSelection) return 'copy'
  if (ev.ctrlKey && ev.key === 'Tab') return 'menu'
  return ev.metaKey ? 'menu' : 'terminal'
}
