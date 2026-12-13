// This is the single file access policy for thumbnails, the viewer and Quick Look.
// Renderer paths, tool output and terminal text are all untrusted.
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { homedir } from 'node:os'
import { picturePath } from '../shared/pictureLinks'
import type { PictureFolder } from '../shared/pictureLinks'
import type { Result, Step } from '../shared/types'

export interface PictureFile {
  readonly path: string
  readonly mime: string
  readonly size: number
  readonly dev: number
  readonly ino: number
}

const LIMIT = 60 * 1024 * 1024
const FAILED = { ok: false, error: 'This image is unavailable. Check the file and try again.' } as const
const DENIED = { ok: false, error: 'Only images in this folder or opened by this session can be shown.' } as const
const GENERATIONS = join(homedir(), '.codex', 'generated_images') + '/'
const hidden = (path: string): boolean => path.replace(GENERATIONS, '/').split('/').some((segment) => segment.startsWith('.'))

// macOS aliases /var and /tmp to their actual locations under /private.
const canonical = (path: string): string => path.replace(/^\/(var|tmp)\//, '/private/$1/').normalize('NFC')
const same = (a: string, b: string): boolean => canonical(a) === canonical(b)

/** Require raster content as well as an image extension. Never pass SVG or HTML to the window. */
export function rasterMime(data: Buffer): string | null {
  const signature = data.subarray(0, 12).toString('hex')
  if (signature.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (signature.startsWith('ffd8ff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(data.toString('ascii', 0, 6))) return 'image/gif'
  if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (signature.startsWith('424d')) return 'image/bmp'
  if (/^(49492a00|4d4d002a)/.test(signature)) return 'image/tiff'
  const brand = data.toString('ascii', 4, 12)
  if (/^ftyp(heic|heix|mif1|msf1)/.test(brand)) return 'image/heic'
  if (/^ftyp(avis|avif)/.test(brand)) return 'image/avif'
  return null
}

type Steps = () => Promise<readonly Pick<Step, 'image' | 'confirmed'>[] | null>

/** A missing cwd means the user has switched away from this tab or closed it. */
export async function authorizedPicture(cwd: string | undefined, input: unknown, steps: Steps): Promise<Result<PictureFile>> {
  if (!cwd || typeof input !== 'string') return DENIED
  const file = picturePath(input)
  if (!file || file.split('/').includes('..')) return DENIED
  const path = resolve(cwd, file.startsWith('~/') ? join(homedir(), file.slice(2)) : file)
  if (hidden(path)) return DENIED
  try {
    const local = relative(cwd, path)
    const outside = local === '..' || local.startsWith('../') || isAbsolute(local)
    if (outside && !(await steps())?.some((step) => step.confirmed === true && step.image === input)) return DENIED
    const expected = outside ? path : join(await realpath(cwd), local)
    const actual = await realpath(path)
    if (!same(expected, actual) || hidden(actual)) return DENIED
    if (!(await lstat(actual)).isFile()) return FAILED
    const handle = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await handle.stat()
      if (!info.isFile()) return FAILED
      if (!info.size) return { ok: false, error: 'This image is empty. Try again when it finishes saving.' }
      if (info.size > LIMIT) return { ok: false, error: 'This image is over the 60 MB preview limit.' }
      const header = Buffer.alloc(12)
      await handle.read(header, 0, header.length, 0)
      const mime = rasterMime(header)
      const format = extname(actual).slice(1).toLowerCase().replace(/^jpg$/, 'jpeg').replace(/^tif$/, 'tiff')
      if (!mime || mime !== 'image/' + format) return { ok: false, error: 'This file does not contain a supported image.' }
      return { ok: true, value: { path: actual, mime, size: info.size, dev: info.dev, ino: info.ino } }
    } finally {
      await handle.close()
    }
  } catch {
    return FAILED
  }
}

const SKIP = new Set(['node_modules', '__pycache__', 'Pods', 'vendor', 'Library'])
const MAX_FOLDERS = 64
const MAX_ITEMS = 96

/** On demand only. Bounded breadth-first traversal, no links, dot folders or dependency trees. */
export async function folderPictures(cwd: string | undefined, budget = 2400): Promise<Result<PictureFolder>> {
  if (!cwd || hidden(cwd)) return DENIED
  const files: { readonly path: string; readonly time: number }[] = []
  const queue = [cwd]
  let truncated = false
  try {
    const root = await realpath(cwd)
    if (hidden(root)) return DENIED
    for (let i = 0; i < queue.length && budget > 0; i++) {
      const dir = queue[i]!
      if (i !== 0 && !same(await realpath(dir).catch(() => ''), join(root, relative(cwd, dir)))) continue
      const entries = await opendir(dir).catch(() => null)
      if (!entries) {
        if (dir === cwd) return FAILED
        continue
      }
      for await (const entry of entries) {
        if (--budget < 0) break
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.endsWith('.app')) {
          if (queue.length < MAX_FOLDERS) queue.push(path)
          else truncated = true
        } else if (entry.isFile() && picturePath(path)) {
          const info = await lstat(path).catch(() => null)
          if (info?.isFile() && info.size > 0 && info.size <= LIMIT) files.push({ path, time: info.mtimeMs })
        }
      }
    }
    const paths = files.sort((a, b) => b.time - a.time || a.path.localeCompare(b.path)).slice(0, MAX_ITEMS).map((entry) => entry.path)
    return { ok: true, value: { paths, truncated: truncated || budget <= 0 || files.length > MAX_ITEMS } }
  } catch {
    return { ok: false, error: 'This folder is unavailable. Check that the drive is connected.' }
  }
}
