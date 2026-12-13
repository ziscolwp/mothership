// Web links from Mothership open in Brave (user, 2026-12-06: "i want it to use brave only, it opened safari").
// Three paths: a link clicked in a tab, a page asking for a new window, and `open <url>` run inside a tab.

import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openShim, webLink } from '../src/main/browser'

describe('webLink', () => {
  it('keeps http and https links', () => {
    expect(webLink('http://localhost:4150/TE-Full')).toBe('http://localhost:4150/TE-Full')
    expect(webLink('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
  })

  it('refuses anything that is not a web link', () => {
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@b.c', 'localhost:3000', '', 'not a url', 42, null, undefined]) {
      expect(webLink(bad)).toBeNull()
    }
  })
})

describe('openShim', () => {
  // A stand-in for /usr/bin/open that records the arguments it was given, one per line.
  const run = (...args: string[]): string[] => {
    const dir = mkdtempSync(join(tmpdir(), 'mothership-open-'))
    const log = join(dir, 'log')
    const real = join(dir, 'real-open')
    writeFileSync(real, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > '${log}'\n`)
    chmodSync(real, 0o755)
    const shim = join(dir, 'open')
    writeFileSync(shim, openShim(real, 'Brave Browser'))
    chmodSync(shim, 0o755)
    execFileSync(shim, args)
    return readFileSync(log, 'utf8').split('\n').filter(Boolean)
  }

  it('opens a web link in Brave', () => {
    expect(run('http://localhost:4150/TE-Full')).toEqual(['-a', 'Brave Browser', 'http://localhost:4150/TE-Full'])
    expect(run('https://example.com')).toEqual(['-a', 'Brave Browser', 'https://example.com'])
  })

  it('leaves everything else to the system open, unchanged', () => {
    expect(run('/Volumes/x/video.prproj')).toEqual(['/Volumes/x/video.prproj'])
    expect(run('-a', 'Google Chrome', 'https://example.com')).toEqual(['-a', 'Google Chrome', 'https://example.com'])
    expect(run('-R', 'file with spaces.png')).toEqual(['-R', 'file with spaces.png'])
  })
})

describe('the tab kit', () => {
  it("installs the shim and puts it first on Claude's PATH", async () => {
    const { writeShellKit } = await import('../src/main/shell')
    const kit = mkdtempSync(join(tmpdir(), 'mothership kit '))
    await writeShellKit(kit)
    expect(readFileSync(join(kit, 'bin', 'open'), 'utf8')).toBe(openShim())
    // What claude.sh gives the programs Claude starts: the kit's bin first, so `open` is the shim.
    const script = readFileSync(join(kit, 'claude.sh'), 'utf8').split('\n').find((l) => l.startsWith('PATH='))
    const found = execFileSync('/bin/sh', ['-c', `${script!.replace('$(dirname "$0")', '$KIT')}; command -v open`], {
      encoding: 'utf8',
      env: { ...process.env, KIT: kit }
    })
    expect(found.trim()).toBe(join(kit, 'bin', 'open'))
    expect(readFileSync(join(kit, 'launch.sh'), 'utf8')).toContain('PATH="$dir/bin:$PATH"; export PATH')
  })
})
