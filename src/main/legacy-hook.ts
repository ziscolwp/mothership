// The hook script for sessions that still run on the app's host from before hosts had a folder per
// build (it sits in the app's folder itself). That host cannot be updated while its sessions run,
// and to it every end of a turn means "finished", also while agents the turn started still work.
// Its sessions run this script afresh for each event, so the script is where that is put right:
// it keeps such a turn's end from the old host, and the session stays Working until the turn after
// the last agent has reported back.

import { chmod, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** The same script the old host wrote, with the one check added. Claude Code's JSON has no spaces. */
export const LEGACY_HOOK_SCRIPT = String.raw`#!/bin/sh
# Mothership: hands one Claude Code hook event to the app. Does nothing outside the app's sessions.
if [ -z "$CLIENT_SESSIONS_TAB" ] || [ -z "$CLIENT_SESSIONS_EVENTS" ] || [ ! -d "$CLIENT_SESSIONS_EVENTS" ]; then
  cat > /dev/null
  exit 0
fi
tmp=$(mktemp "$CLIENT_SESSIONS_EVENTS/.ev.XXXXXX") || exit 0
{ printf '{"tab":"%s","input":' "$CLIENT_SESSIONS_TAB"; cat; printf '}\n'; } > "$tmp"
# This session's host is from before the app knew about background agents. A turn that ends while
# agents it started still run is not finished (unless it ends on a question to you): the host is
# not told, so the session stays Working until the turn after the last agent reports back.
# (Only when the last check answers a clean "no question": if it fails, the event goes on as ever.)
if grep -q '"hook_event_name":"Stop"' "$tmp" && grep -Eq '"type":"(subagent|workflow|teammate|cloud session|MCP task)"' "$tmp"; then
  grep -Eq '"last_assistant_message":"([^"\\]|\\.)*\?([ *_)]|\\n|\\")*"' "$tmp"
  if [ $? -eq 1 ]; then
    rm -f "$tmp"
    exit 0
  fi
fi
mv "$tmp" "$tmp.json"
exit 0
`

/** Puts the script in place of the old host's hook.sh, in one step (sessions run it all the time). */
export async function patchLegacyHook(home: string): Promise<void> {
  const script = join(home, 'hook.sh')
  const next = `${script}.${process.pid}.next`
  await writeFile(next, LEGACY_HOOK_SCRIPT, 'utf8')
  await chmod(next, 0o755)
  await rename(next, script)
}
