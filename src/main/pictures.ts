// Keep all picture access in main. The renderer gets a bounded image data URL,
// never a file: URL or unrestricted access to the filesystem.
import { ipcMain, nativeImage } from 'electron'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { CH } from '../shared/api'
import type { Result, Step } from '../shared/types'
import { authorizedPicture, folderPictures, rasterMime } from './pictureFiles'
import type { PictureFile } from './pictureFiles'

const INACTIVE = { ok: false, error: 'Open this session to preview its images.' } as const
const FAILED = { ok: false, error: 'Could not open this image. Try Quick Look or check the file in Finder.' } as const
const BROWSER_FORMATS = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'])
const MB = 1024 * 1024

/** Full resolution for common file types. Cap the allocation even if the file is still growing. */
async function original(file: PictureFile): Promise<Result<string>> {
  const handle = await open(file.path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size !== file.size || info.dev !== file.dev || info.ino !== file.ino) return FAILED
    const data = Buffer.alloc(info.size)
    const { bytesRead } = await handle.read(data, 0, info.size, 0)
    if (bytesRead !== info.size || rasterMime(data) !== file.mime) return FAILED
    return { ok: true, value: `data:${file.mime};base64,${data.toString('base64')}` }
  } finally {
    await handle.close()
  }
}

async function render(file: PictureFile, large: boolean): Promise<Result<string>> {
  const browser = BROWSER_FORMATS.has(file.mime)
  if (large && browser && file.size <= 16 * MB) return original(file)
  const edge = large ? 2048 : 480
  const small = await nativeImage.createThumbnailFromPath(file.path, { width: edge, height: edge }).catch(() => null)
  if (small && !small.isEmpty()) {
    const png = small.toPNG()
    if (png.length) return { ok: true, value: `data:image/png;base64,${png.toString('base64')}` }
  }
  return browser && file.size <= 2 * MB ? original(file) : FAILED
}

interface PictureWindow {
  readonly webContents: unknown
  previewFile(path: string): void
}

export function pictureHandlers(
  cwdFor: (id: string) => string | undefined,
  steps: (id: string) => Promise<readonly Step[] | null>,
  current: () => PictureWindow | null
): void {
  ipcMain.handle(CH.pictures, async (event, id: unknown) => {
    if (typeof id !== 'string' || current()?.webContents !== event.sender) return INACTIVE
    const cwd = cwdFor(id)
    if (!cwd) return INACTIVE
    const result = await folderPictures(cwd)
    return cwdFor(id) === cwd ? result : INACTIVE
  })
  for (const channel of [CH.thumb, CH.preview]) {
    ipcMain.handle(channel, async (event, id: unknown, path: unknown, large: unknown) => {
      const win = current()
      if (!win || event.sender !== win.webContents || typeof id !== 'string') return INACTIVE
      const cwd = cwdFor(id)
      if (!cwd) return INACTIVE
      const active = (): boolean => current() === win && cwdFor(id) === cwd
      const file = await authorizedPicture(cwd, path, () => steps(id))
      if (!file.ok) return file
      if (!active()) return INACTIVE
      try {
        if (channel === CH.preview) {
          win.previewFile(file.value.path)
          return { ok: true, value: null }
        }
        const result = await render(file.value, large === true)
        return active() ? result : INACTIVE
      } catch {
        return FAILED
      }
    })
  }
}
