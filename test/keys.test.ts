import { describe, expect, it } from 'vitest'
import { SENDS, terminalKey } from '../src/renderer/keys'

const key = (key: string, mods: { meta?: boolean; ctrl?: boolean; shift?: boolean } = {}, type = 'keydown') => ({ type, key, metaKey: mods.meta === true, ctrlKey: mods.ctrl === true, shiftKey: mods.shift === true })

describe('a key pressed in a terminal', () => {
  it('goes to Claude when it is typing', () => {
    expect(terminalKey(key('a'), false)).toBe('terminal')
    expect(terminalKey(key('Tab'), false)).toBe('terminal')
    // Shift+Tab is Claude's own key (it cycles the permission mode).
    expect(terminalKey(key('Tab', { shift: true }), false)).toBe('terminal')
    expect(terminalKey(key('c', { ctrl: true }), false)).toBe('terminal')
    expect(terminalKey(key('a', {}, 'keyup'), false)).toBe('terminal')
  })

  it('goes to the menu for the keys that switch sessions, never into Claude', () => {
    expect(terminalKey(key('Tab', { ctrl: true }), false)).toBe('menu')
    expect(terminalKey(key('Tab', { ctrl: true, shift: true }), false)).toBe('menu')
    expect(terminalKey(key('1', { meta: true }), false)).toBe('menu')
    expect(terminalKey(key('j', { meta: true }), false)).toBe('menu')
    expect(terminalKey(key('v', { meta: true }), false)).toBe('menu')
  })

  it('copies a selection with ⌘C, and makes a new line with Shift+Enter', () => {
    expect(terminalKey(key('c', { meta: true }), true)).toBe('copy')
    expect(terminalKey(key('c', { meta: true }), false)).toBe('menu')
    expect(terminalKey(key('Enter', { shift: true }), false)).toBe('newline')
    expect(terminalKey(key('Enter'), false)).toBe('terminal')
  })

  it('⌘Enter makes a new line too, and never sends the prompt', () => {
    expect(terminalKey(key('Enter', { meta: true }), false)).toBe('newline')
    // The keypress that follows would reach Claude as a plain Enter: it is dropped.
    expect(terminalKey(key('Enter', { meta: true }, 'keypress'), false)).toBe('drop')
    expect(terminalKey(key('Enter', { shift: true }, 'keypress'), false)).toBe('drop')
    expect(terminalKey(key('Enter', {}, 'keypress'), false)).toBe('terminal')
  })

  it('edits the line the Mac way: ⌘⌫ deletes it, ⌘← and ⌘→ go to its ends', () => {
    expect(terminalKey(key('Backspace', { meta: true }), false)).toBe('delete-line')
    expect(terminalKey(key('ArrowLeft', { meta: true }), false)).toBe('line-start')
    expect(terminalKey(key('ArrowRight', { meta: true }), false)).toBe('line-end')
    expect(terminalKey(key('Backspace'), false)).toBe('terminal')
    expect(terminalKey(key('ArrowLeft'), false)).toBe('terminal')
    expect(SENDS['delete-line']).toBe('\x15')
    expect(SENDS.newline).toBe('\x1b\r')
  })
})
