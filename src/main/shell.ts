// What a tab runs: Claude with the app's hooks, and, once Claude exits, your own shell in the same
// folder, so the tab carries on as a plain terminal. `claude` typed there starts Claude with the
// hooks again, so the app follows it like before. Small scripts in the host's folder, beside hook.sh.

import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CLAUDE_EXIT } from '../shared/state'
import type { Provider } from '../shared/profiles'
import { selectAccount } from './providerLaunch'
import { openShim } from './browser'

/** Claude with the app's hooks; tells the app once it has exited. */
const CLAUDE_SCRIPT = `#!/bin/sh
# Mothership: Claude with the app's hooks, and a word to the app once it has exited.
# bin/ first: its \`open\` sends web links to Brave (see main/browser.ts).
PATH="$(dirname "$0")/bin:$PATH"; export PATH
${selectAccount}
"\${CLIENT_SESSIONS_CLAUDE:-claude}" --settings "$CLIENT_SESSIONS_SETTINGS" "$@"
code=$?
printf '{"hook_event_name":"${CLAUDE_EXIT}","exit_code":%s}' "$code" | /bin/sh "$(dirname "$0")/hook.sh"
exit $code
`

// All commands and options are fixed. Names and directories are always quoted data.
const ASSISTANT_SCRIPT = `#!/bin/sh
dir=$(dirname "$0")
if [ -n "$CLIENT_SESSIONS_CWD" ]; then cd "$CLIENT_SESSIONS_CWD" || exit 1; fi
${selectAccount}
if [ "$CLIENT_SESSIONS_PROVIDER" = claude ]; then
  exec /bin/sh "$dir/claude.sh" "$@"
fi
printf '{"hook_event_name":"SessionStart"}' | /bin/sh "$dir/hook.sh"
case "$CLIENT_SESSIONS_PROVIDER" in
  codex) "$CLIENT_SESSIONS_PROGRAM" --no-daemon -c 'tui.terminal_title=["activity","app-name","thread-id","run-state","weekly-limit"]' "$@" ;;
  grok) "$CLIENT_SESSIONS_PROGRAM" "$@" ;;
  *) exit 64 ;;
esac
code=$?
printf '{"hook_event_name":"${CLAUDE_EXIT}","exit_code":%s}' "$code" | /bin/sh "$dir/hook.sh"
exit $code
`

/** What the tab starts: the selected assistant, then your shell. */
const LAUNCH_SCRIPT = `#!/bin/sh
# Mothership: runs Claude in this tab, then leaves a plain terminal in the same folder.
dir=$(dirname "$0")
PATH="$dir/bin:$PATH"; export PATH
/bin/sh "$dir/assistant.sh" "$@"
shell="\${CLIENT_SESSIONS_USER_SHELL:-\${SHELL:-/bin/zsh}}"
printf '\\n\\033[2m%s\\033[0m\\n' "$CLIENT_SESSIONS_LABEL has exited. This is a terminal in the same folder."
case "\${shell##*/}" in
  zsh)
    if [ -n "\${ZDOTDIR+x}" ]; then CLIENT_SESSIONS_USER_ZDOTDIR="$ZDOTDIR"; export CLIENT_SESSIONS_USER_ZDOTDIR; fi
    ZDOTDIR="$dir/zsh"; export ZDOTDIR
    exec "$shell" -i ;;
  bash) exec "$shell" --rcfile "$dir/bashrc" -i ;;
  *) exec "$shell" -i ;;
esac
`

/** zsh reads this first (ZDOTDIR points here), and everything after it from your own folder. */
const ZSHENV = `# Mothership: your own zsh files run as always; \`claude\` typed here reports to the app again.
if [[ -n "\${CLIENT_SESSIONS_USER_ZDOTDIR+x}" ]]; then
  export ZDOTDIR="$CLIENT_SESSIONS_USER_ZDOTDIR"
  unset CLIENT_SESSIONS_USER_ZDOTDIR
else
  unset ZDOTDIR
fi
[[ -f "\${ZDOTDIR:-$HOME}/.zshenv" ]] && source "\${ZDOTDIR:-$HOME}/.zshenv"
if [[ -o interactive && -n "$CLIENT_SESSIONS_KIT" && "$CLIENT_SESSIONS_PROVIDER" = claude ]]; then
  claude() { /bin/sh "$CLIENT_SESSIONS_KIT/claude.sh" "$@" }
fi
`

const BASHRC = `# Mothership: your own bash file runs as always; \`claude\` typed here reports to the app again.
[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"
if [ "$CLIENT_SESSIONS_PROVIDER" = claude ]; then claude() { /bin/sh "$CLIENT_SESSIONS_KIT/claude.sh" "$@"; }; fi
`

/** Writes the tab scripts into `dir` (every launch, so they match this version of the app). */
export async function writeShellKit(dir: string): Promise<void> {
  await mkdir(join(dir, 'zsh'), { recursive: true })
  await mkdir(join(dir, 'bin'), { recursive: true })
  await writeFile(join(dir, 'bin', 'open'), openShim(), 'utf8')
  await chmod(join(dir, 'bin', 'open'), 0o755)
  for (const [name, text] of [['assistant.sh', ASSISTANT_SCRIPT], ['claude.sh', CLAUDE_SCRIPT], ['launch.sh', LAUNCH_SCRIPT]] as const) {
    await writeFile(join(dir, name), text, 'utf8')
    await chmod(join(dir, name), 0o755)
  }
  await writeFile(join(dir, 'zsh', '.zshenv'), ZSHENV, 'utf8')
  await writeFile(join(dir, 'bashrc'), BASHRC, 'utf8')
}

/**
 * What your login shell runs in a new tab. Plain words only, so zsh, bash and fish all read it;
 * the shell's -l -i loads the same PATH (and claude) as your own terminal.
 */
export function launchCommand(resume: boolean, named: boolean, provider: Provider = 'claude'): string {
  if (provider === 'codex') return 'exec /bin/sh "$CLIENT_SESSIONS_KIT/launch.sh"' + (resume ? ' resume "$CLIENT_SESSIONS_CLAUDE_ID"' : '')
  const id = resume ? '--resume "$CLIENT_SESSIONS_CLAUDE_ID"' : '--session-id "$CLIENT_SESSIONS_CLAUDE_ID"'
  return `exec /bin/sh "$CLIENT_SESSIONS_KIT/launch.sh" ${id}${provider === 'claude' && named ? ' --name "$CLIENT_SESSIONS_NAME"' : ''}`
}

/** Use the same account and folder even if an alias or cd changed the interactive shell. */
export function relaunchLine(_shell: string, claudeId: string, talked: boolean, provider: Provider = 'claude'): string {
  const command = '/bin/sh "$CLIENT_SESSIONS_KIT/assistant.sh"'
  if (provider === 'codex') return command + (talked ? ' resume ' + claudeId : '')
  return command + (talked ? ' --resume ' : ' --session-id ') + claudeId
}
