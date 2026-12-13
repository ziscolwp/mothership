import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { pictureLinks } from '../shared/pictureLinks'
import type { Provider, Usage } from '../shared/profiles'
import type { HookInput } from '../shared/types'
import { withoutClaudeSession } from './claude-env'

type Environment = Readonly<Record<string, string | undefined>>

// Finder doesn't inherit the PATH from a login terminal. Only use absolute locations here.
function searchDirs(env: Environment): string[] {
  return [...new Set([join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin',
    join(homedir(), '.grok/bin'), ...(env.PATH ?? '').split(':'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'].filter(isAbsolute))]
}

export function assistantProgram(provider: Provider, env: Environment = process.env): string {
  const override = env['CLIENT_SESSIONS_' + provider.toUpperCase()]
  if (override && isAbsolute(override)) return override
  for (const dir of searchDirs(env)) {
    try {
      const path = join(dir, provider)
      accessSync(path, constants.X_OK)
      return path
    } catch {
      // A CLI may also be provided by the interactive shell.
    }
  }
  return provider
}

export const loginArgs = (provider: Provider): string[] =>
  provider === 'claude' ? ['auth', 'login', '--claudeai'] : provider === 'grok' ? ['login', '--oauth'] : ['login']

const accountHome = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME', grok: 'GROK_HOME' }
const overrides = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_BASE_URL',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'CODEX_AUTH_TOKEN',
  'XAI_API_KEY', 'GROK_API_KEY', 'GROK_AUTH_TOKEN', 'GROK_LEADER_SOCKET'
]
// Reapply after shell startup so a .zshrc export cannot silently undo account selection.
export const selectAccount = `if [ "$CLIENT_SESSIONS_ISOLATED" = 1 ]; then
  unset ${overrides.join(' ')}
fi
case "$CLIENT_SESSIONS_PROVIDER" in
  claude)
    if [ "$CLIENT_SESSIONS_DEFAULT_CLAUDE" = 1 ]; then unset CLAUDE_CONFIG_DIR
    else export CLAUDE_CONFIG_DIR="$CLIENT_SESSIONS_ACCOUNT"
    fi ;;
  codex) export CODEX_HOME="$CLIENT_SESSIONS_ACCOUNT" ;;
  grok) export GROK_HOME="$CLIENT_SESSIONS_ACCOUNT" ;;
esac`

export function assistantEnv(provider: Provider, home: string, isolated: boolean, env: Environment = process.env): Record<string, string> {
  const result = withoutClaudeSession(env)
  for (const key of Object.keys(result)) {
    if (/^(ELECTRON_|CLIENT_SESSIONS_|CODEX_(THREAD_ID|SESSION_ID|INTERNAL_|SANDBOX|TUI_|SHELL|APP_SERVER|CI$))/.test(key) || (isolated && overrides.includes(key))) delete result[key]
  }
  // A Mac that normally starts Claude without an explicit override must keep that login scope.
  if (provider === 'claude' && home === join(homedir(), '.claude') && !env.CLAUDE_CONFIG_DIR) {
    delete result.CLAUDE_CONFIG_DIR
    result.CLIENT_SESSIONS_DEFAULT_CLAUDE = '1'
  } else result[accountHome[provider]] = home
  return { ...result, PATH: searchDirs(env).join(':'),
    CLIENT_SESSIONS_PROVIDER: provider, CLIENT_SESSIONS_ACCOUNT: home, CLIENT_SESSIONS_ISOLATED: isolated ? '1' : '0' }
}

export function readWeekly(event: HookInput, now = Date.now()): Usage | undefined {
  const { usedPercent, resetsAt } = event
  if (event.hook_event_name !== 'WeeklyUsage' || typeof usedPercent !== 'number' ||
    !Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100 ||
    typeof resetsAt !== 'number' || !Number.isSafeInteger(resetsAt) || resetsAt <= now / 1000 ||
    resetsAt > now / 1000 + 8 * 86400) return
  return { usedPercent, resetsAt, observedAt: now }
}

export function inProject(cwd: string, path: string): boolean {
  const local = relative(cwd, resolve(cwd, path))
  return !local.startsWith('../') && local !== '..' && !isAbsolute(local) && !path.startsWith('~/')
}

// Only actual tool reads can authorize an external file, never an assistant's text.
export function sessionImages(cwd: string, message: string): string[] {
  const paths = new Set<string>()
  for (const {path} of pictureLinks(message)) {
    if (inProject(cwd, path)) paths.add(resolve(cwd, path))
  }
  return [...paths]
}
