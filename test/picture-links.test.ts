import { describe, expect, it } from 'vitest'
import { galleryPaths, pictureLinks, picturePath } from '../src/shared/pictureLinks'

describe('local image links', () => {
  it('finds the clickable span without surrounding punctuation or prose', () => {
    const line = '✓ Saved frame.png, "Shot 2/Still 3.JPG" and (./a/b.webp).'
    const found = pictureLinks(line)
    expect(found.map(({ path }) => path)).toEqual(['frame.png', 'Shot 2/Still 3.JPG', './a/b.webp'])
    expect(found.map(({ index, length }) => line.slice(index, index + length))).toEqual(found.map(({ path }) => path))
  })
  it('keeps spaces in Markdown, escaped paths, and local URLs', () => {
    expect(pictureLinks('![results](/Work/Video 1/scene.png) and `a bb.jpg`').map((link) => link.path)).toEqual(['/Work/Video 1/scene.png', 'a bb.jpg'])
    expect(pictureLinks('See /Users/me/Video 3/output 2.avif')[0]?.path).toBe('/Users/me/Video 3/output 2.avif')
    expect(pictureLinks('See a\\ b.png')[0]?.path).toBe('a b.png')
    expect(pictureLinks('file:///Users/me/Shot%20A.HEIC')[0]?.path).toBe('/Users/me/Shot A.HEIC')
    expect(picturePath('file:///a/shot%20A.png')).toBe('/a/shot A.png')
    expect(picturePath('file://remote/a.png')).toBeNull()
    expect(picturePath('file:///%ff.png')).toBeNull()
  })
  it('excludes web URLs and unsupported or deceptive extensions', () => {
    expect(pictureLinks('https://service.com/a/photo.jpg http://s/t.png file://remote/b.webp')).toEqual([])
    expect(pictureLinks('scene.svg notes.md a.png.txt')).toEqual([])
    expect(picturePath('javascript:alert.png')).toBeNull()
    expect(picturePath('//remote/a.png')).toBeNull()
    expect(picturePath('bad\u0000.png')).toBeNull()
    expect(picturePath('')).toBeNull()
  })
  it('uses the link target instead of trying to load a Markdown label', () => {
    expect(pictureLinks('![frame.png](https://example.test/frame.png)')).toEqual([])
    expect(pictureLinks('[frame.jpg](/Video%201/Shot.jpg)').map((link) => link.path)).toEqual(['/Video 1/Shot.jpg'])
    expect(pictureLinks('**/work/Still A.png**').map((link) => link.path)).toEqual(['/work/Still A.png'])
    expect(pictureLinks('[one](file:///Users/me/Shot%20A.jpg)').map((link) => link.path)).toEqual(['/Users/me/Shot A.jpg'])
    expect(pictureLinks('a.png '.repeat(100))).toHaveLength(40)
  })
  it('shows the most recently seen session images first and excludes duplicates from the folder', () => {
    expect(galleryPaths('/work', [{ image: './a.png' }, { image: null }, { image: 'b.jpg' }, { image: '/work/a.png' }], ['/work/a.png', '/work/b.jpg', '/work/c.gif']))
      .toEqual({ session: ['/work/a.png', 'b.jpg'], folder: ['/work/c.gif'] })
  })
})
