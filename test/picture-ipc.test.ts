import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pictureHandlers } from '../src/main/pictures'
import { CH } from '../src/shared/api'

const boundary = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<{ ok: boolean; value?: string }>>(),
  thumbnail: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (key: string, fn: (...args: unknown[]) => Promise<{ ok: boolean }>) => boundary.handlers.set(key, fn) },
  nativeImage: { createThumbnailFromPath: boundary.thumbnail }
}))
const event = { sender: {} }
const folder = join(import.meta.dirname, '..', 'build')
const preview = vi.fn()
let active = true
const invoke = async (channel: string, ...args: unknown[]) => boundary.handlers.get(channel)!(event, ...args)

beforeEach(() => {
  boundary.handlers.clear()
  boundary.thumbnail.mockReset()
  preview.mockClear()
  active = true
  const win = { webContents: event.sender, previewFile: preview }
  pictureHandlers((id) => active && id === 'current' ? folder : undefined, async () => null, () => win)
})

describe('viewer bridge', () => {
  it('returns a thumbnail, viewer image and Quick Look only for the active tab', async () => {
    boundary.thumbnail.mockResolvedValue({ isEmpty: () => false, toPNG: () => Buffer.from('small') })
    expect(await invoke(CH.thumb, 'current', 'icon.png')).toEqual({ ok: true, value: 'data:image/png;base64,c21hbGw=' })
    expect((await invoke(CH.thumb, 'current', 'icon.png', true)).value).toMatch(/^data:image\/png;base64,iVBOR/)
    expect((await invoke(CH.pictures, 'current')).ok).toBe(true)
    expect((await invoke(CH.preview, 'current', 'icon.png')).ok).toBe(true)
    expect(preview).toHaveBeenCalledOnce()
    expect((await invoke(CH.preview, 'other', 'icon.png')).ok).toBe(false)
    expect((await invoke(CH.thumb, 'current', 'other.png')).ok).toBe(false)
    expect((await invoke(CH.pictures, 'other')).ok).toBe(false)
    expect((await boundary.handlers.get(CH.thumb)!({ sender: {} }, 'current', 'icon.png')).ok).toBe(false)
    expect(preview).toHaveBeenCalledOnce()
  })
  it('can show small images even if macOS cannot create a thumbnail', async () => {
    boundary.thumbnail.mockRejectedValue(new Error('unavailable'))
    expect((await invoke(CH.thumb, 'current', 'icon.png')).value).toMatch(/^data:image\/png;base64,iVBOR/)
  })
  it('drops in-flight results after a tab switch', async () => {
    boundary.thumbnail.mockImplementation(async () => {
      active = false
      return { isEmpty: () => false, toPNG: () => Buffer.from('small') }
    })
    expect((await invoke(CH.thumb, 'current', 'icon.png')).ok).toBe(false)
  })
})
