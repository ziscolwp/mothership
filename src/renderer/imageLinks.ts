// xterm indexes cells from 1 for links, from 0 for the buffer. Count display
// columns so a caption in another language cannot shift the clickable area.
import { pictureLinks } from '../shared/pictureLinks'

interface Row {
  readonly isWrapped: boolean
  getCell(column: number): { getWidth(): number; getChars(): string } | undefined
}

interface Position {
  readonly x: number
  readonly y: number
}

interface ImageLink {
  readonly path: string
  readonly range: { readonly start: Position; readonly end: Position }
}

export function terminalImages(y: number, cols: number, row: (index: number) => Row | undefined): ImageLink[] {
  let first = y - 1
  while (first > 0 && first > y - 10 && row(first)?.isWrapped) first--
  let line = ''
  const positions: Position[] = []
  for (let i = first; i < y + 9 && line.length < 8192; i++) {
    const current = row(i)
    if (!current || (i !== first && !current.isWrapped)) break
    for (let x = 0; x < cols; x++) {
      const cell = current.getCell(x)
      if (!cell || cell.getWidth() === 0) continue
      const chars = cell.getChars() || ' '
      line += chars
      for (let j = 0; j < chars.length; j++) positions.push({ x: x + 1, y: i + 1 })
    }
  }
  const found: ImageLink[] = []
  for (const { path, index, length } of pictureLinks(line)) {
    const start = positions[index]
    const end = positions[index + length - 1]
    if (start && end && start.y <= y && y <= end.y) found.push({ path, range: { start, end } })
  }
  return found
}
