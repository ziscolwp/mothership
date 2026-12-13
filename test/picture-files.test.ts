import { mkdir, mkdtemp, realpath, rm, symlink, truncate, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { authorizedPicture, folderPictures, rasterMime } from '../src/main/pictureFiles'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const noSteps = async () => null
let tmp: string
let cwd: string
let external: string
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'mothership-pictures-'))
  cwd = join(tmp, 'Work')
  external = join(tmp, 'other.png')
  await mkdir(join(cwd, 'Output'), { recursive: true })
  await writeFile(join(cwd, 'Output', 'Still 1.PNG'), png)
  await writeFile(external, png)
})
afterEach(async () => { await rm(tmp, { recursive: true, force: true }) })

describe('session picture access', () => {
  it('resolves relative and absolute files under the selected folder', async () => {
    const path = join(cwd, 'Output', 'Still 1.PNG')
    for (const file of [path, './Output/Still 1.PNG']) {
      expect(await authorizedPicture(cwd, file, noSteps)).toMatchObject({ ok: true, value: { path: await realpath(path), mime: 'image/png' } })
    }
  })
  it('accepts a shot outside the folder only if the host has it in this session', async () => {
    expect((await authorizedPicture(cwd, external, noSteps)).ok).toBe(false)
    expect((await authorizedPicture(cwd, external, async () => [{ image: external }])).ok).toBe(false)
    expect((await authorizedPicture(cwd, external, async () => [{ image: external, confirmed: true }])).ok).toBe(true)
    expect((await authorizedPicture(cwd, '../other.png', async () => [{ image: '../other.png' }])).ok).toBe(false)
    expect((await authorizedPicture(undefined, external, async () => [{ image: external }])).ok).toBe(false)
  })
  it('rejects links, hidden files, malformed inputs and non-images even when a step claims them', async () => {
    await writeFile(join(cwd, 'fake.png'), 'A text document pretending to be an image')
    await writeFile(join(cwd, '.hidden.png'), png)
    await symlink(external, join(cwd, 'link.png'))
    await symlink(tmp, join(cwd, 'other'))
    for (const file of ['fake.png', 'missing.png', '.hidden.png', 'link.png', 'other/other.png', 'Output', 'note.md', 'https://a/img.jpg', null, {}]) {
      expect((await authorizedPicture(cwd, file, async () => [{ image: String(file) }])).ok).toBe(false)
    }
  })
  it('rejects an extension that disguises another file type', async () => {
    await writeFile(join(cwd, 'mismatch.jpg'), png)
    expect((await authorizedPicture(cwd, 'mismatch.jpg', noSteps)).ok).toBe(false)
  })
  it('recognizes allowed raster signatures and rejects SVG or arbitrary text', () => {
    for (const [hex, type] of [
      ['ffd8ff', 'jpeg'], ['474946383961', 'gif'], ['524946460000000057454250', 'webp'], ['424d', 'bmp'],
      ['49492a00', 'tiff'], ['4d4d002a', 'tiff'], ['000000006674797068656963', 'heic'], ['000000006674797061766966', 'avif']
    ] as const) expect(rasterMime(Buffer.from(hex, 'hex'))).toBe('image/' + type)
    expect(rasterMime(Buffer.from('<svg>'))).toBeNull()
    expect(rasterMime(Buffer.from('random text'))).toBeNull()
  })
  it('bounds size and distinguishes a file being rendered', async () => {
    const target = join(cwd, 'large.png')
    await writeFile(target, '')
    expect(await authorizedPicture(cwd, target, noSteps)).toMatchObject({ ok: false, error: expect.stringMatching(/empty|ready/i) })
    await truncate(target, 61 * 1024 * 1024)
    expect(await authorizedPicture(cwd, target, noSteps)).toMatchObject({ ok: false, error: expect.stringMatching(/60/) })
  })
})

describe('project image browser', () => {
  it('shows the newest files first, skipping hidden, dependencies and links', async () => {
    await symlink(tmp, join(cwd, 'link'))
    for (const name of ['.hidden', 'node_modules']) {
      await mkdir(join(cwd, name))
      await writeFile(join(cwd, name, 'hidden.jpg'), png)
    }
    await writeFile(join(cwd, 'notes.md'), 'text')
    const first = join(cwd, 'first.png')
    await writeFile(first, png)
    await utimes(first, 1, 1)
    expect(await folderPictures(cwd)).toEqual({ ok: true, value: { paths: [join(cwd, 'Output', 'Still 1.PNG'), first], truncated: false } })
  })
  it('limits the grid and avoids rendering zero-byte files', async () => {
    await Promise.all(Array.from({ length: 99 }, (_, n) => writeFile(join(cwd, 'test' + n + '.png'), png)))
    await writeFile(join(cwd, 'empty.png'), '')
    const result = await folderPictures(cwd)
    expect(result).toMatchObject({ ok: true, value: { truncated: true } })
    if (result.ok) {
      expect(result.value.paths).toHaveLength(96)
      expect(result.value.paths).not.toContain(join(cwd, 'empty.png'))
    }
  })
  it('bounds scans and reports unavailable projects', async () => {
    expect(await folderPictures(cwd, 1)).toMatchObject({ ok: true, value: { truncated: true } })
    expect((await folderPictures(undefined)).ok).toBe(false)
    expect((await folderPictures(join(cwd, 'missing'))).ok).toBe(false)
  })
})
