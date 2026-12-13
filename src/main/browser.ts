// Web links from Mothership open in Brave, never Safari (user, 2026-12-06: "i want it to use brave only").
// Three paths lead here: a link clicked in a tab, a page asking for a new window, and `open <url>` run
// inside a tab (Claude's localhost previews, Remotion Studio, Vite), which goes through the shim below.
// If Brave is missing, the Mac's default browser opens the link instead.

import { execFile } from 'node:child_process'

export const BROWSER_APP = 'Brave Browser'

/** `url` when it is an http or https link, else null: nothing else is ever handed to a browser. */
export function webLink(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** Opens a web link in Brave; `fallback` (the default browser) when Brave can't open it. */
export function openInBrowser(url: unknown, fallback: (url: string) => unknown): void {
  const link = webLink(url)
  if (link === null) return
  execFile('/usr/bin/open', ['-a', BROWSER_APP, link], (error) => {
    if (error) void fallback(link)
  })
}

/**
 * The `open` a tab finds first on its PATH: one web link goes to Brave, every other use (files,
 * folders, flags, `-a` another app) is the system's open, unchanged.
 */
export function openShim(realOpen = '/usr/bin/open', app = BROWSER_APP): string {
  return `#!/bin/sh
# Mothership: a web link opens in ${app}; anything else is the system's open, unchanged.
if [ $# -eq 1 ]; then
  case "$1" in
    http://*|https://*) '${realOpen}' -a '${app}' "$1" 2>/dev/null && exit 0 ;;
  esac
fi
exec '${realOpen}' "$@"
`
}
