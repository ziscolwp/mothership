import { describe, expect, it } from 'vitest'
import { listenForImage, openImage } from '../src/renderer/imageBridge'
import { terminalImages } from '../src/renderer/imageLinks'

describe('terminal image clicks', () => {
  it('uses terminal cells, not string indexes, across soft wraps and wide characters', () => {
    const rows = [
      ['✨', '', ' ', '/', 'P', 'r', 'o'],
      ['j', 'e', 'c', 't', '/', 'A', '.'],
      ['p', 'n', 'g', ' ', 'o', 'k', ' ']
    ]
    const getLine = (row: number) => {
      const cells = rows[row]
      if (!cells) return undefined
      return { isWrapped: row > 0, getCell: (i: number) => ({
        getWidth: () => cells[i] === '' ? 0 : cells[i] === '✨' ? 2 : 1,
        getChars: () => cells[i] ?? ''
      }) }
    }
    const found = terminalImages(2, 7, getLine)
    expect(found).toEqual([{ path: '/Project/A.png', range: { start: { x: 4, y: 1 }, end: { x: 3, y: 3 } } }])
    expect(terminalImages(7, 7, getLine)).toEqual([])
  })
  it('routes clicks only to the viewer for the mounted session', () => {
    const selected: unknown[] = []
    const stop = listenForImage('one', (value) => selected.push(value))
    openImage('two', 'x.png')
    openImage('one', 'b.png', ['a.png', 'b.png'])
    openImage('one', 'c.png', [])
    stop()
    openImage('one', 'z.png')
    expect(selected).toEqual([{ paths: ['a.png', 'b.png'], index: 1 }, { paths: ['c.png'], index: 0 }])
  })
})
