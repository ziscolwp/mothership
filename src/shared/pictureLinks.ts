// Plain terminal text and assistant Markdown are untrusted. These are local file
// candidates only. The main process decides whether an image can be opened.
const SUFFIX = String.raw`\.(?:png|jpe?g|gif|webp|bmp|tiff?|heic|avif)`
const HAS_IMAGE = new RegExp(SUFFIX, 'i')
const IMAGE = new RegExp(SUFFIX + '$', 'i')

export interface PictureFolder {
  readonly paths: readonly string[]
  readonly truncated: boolean
}

export interface PictureLink {
  readonly path: string
  readonly index: number
  readonly length: number
}

export function picturePath(text: string): string | null {
  let path = text
  if (/^file:\/\//i.test(text)) {
    if (!/^file:\/\/(?:localhost)?\//i.test(text)) return null
    try {
      path = decodeURIComponent(text.replace(/^file:\/\/(?:localhost)?/i, ''))
    } catch {
      return null
    }
  }
  if (/^[a-z][a-z0-9+.-]*:|^\/\/|[\x00-\x1f]/i.test(path) || path.length > 4096) return null
  return IMAGE.test(path) ? path : null
}

// Scan a bounded amount per line. Paths starting with a slash, quoted paths and
// Markdown targets can have literal spaces. Bare relative paths use escaped spaces.
const FULL = String.raw`[^\n\r"'<>\x60]{1,2048}?` + SUFFIX
const BARE = String.raw`(?:\\ |[^\s"'<>\x60():\\\[\]*]){1,2048}?` + SUFFIX
const TARGET = new RegExp([
  String.raw`(?:^|[\s=:(>])(?:`,
  String.raw`(?<=\()(` + FULL + String.raw`)(?=\))`,
  String.raw`|(?:["'\x60<]|\*\*)(` + FULL + String.raw`)(?=["'\x60>]|\*\*)`,
  String.raw`|((?:file:\/\/|\.?\/|~\/)` + FULL + '|' + BARE + String.raw`)(?=$|[\s,;:!?)\]\x60]|\.(?:\s|$)))`
].join(''), 'gi')

export function pictureLinks(text: string): PictureLink[] {
  const found: PictureLink[] = []
  const sample = text.slice(0, 65_536)
  if (!HAS_IMAGE.test(sample)) return found
  for (const match of sample.matchAll(TARGET)) {
    const raw = match[1] ?? match[2] ?? match[3]
    if (!raw || text.startsWith('](', match.index + match[0].length)) continue
    let candidate = raw.replace(/\\ /g, ' ')
    if (match[1] && !/^file:/i.test(candidate)) {
      try {
        candidate = decodeURIComponent(candidate)
      } catch {
        // A literal percent in a local filename.
      }
    }
    const path = picturePath(candidate)
    if (path === null) continue
    found.push({ index: match.index + match[0].length - raw.length, length: raw.length, path })
    if (found.length === 40) break
  }
  return found
}

/** Most recent first, one tile for each file even when opened repeatedly. */
export function galleryPaths(cwd: string, steps: readonly { readonly image: string | null }[], files: readonly string[]): { session: string[]; folder: string[] } {
  const seen = new Set<string>()
  const session: string[] = []
  for (const { image } of [...steps].reverse()) {
    if (!image) continue
    const key = image.startsWith('/') ? image : `${cwd.replace(/\/$/, '')}/${image.replace(/^\.\//, '')}`
    if (seen.has(key)) continue
    seen.add(key)
    session.push(image)
  }
  return { session, folder: files.filter((path) => !seen.has(path)) }
}
