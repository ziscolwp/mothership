// The variables a running Claude Code session gives the programs it starts. When the app or its host
// is started from one (an install done by Claude), every tab would inherit them, and a Claude with
// CLAUDE_CODE_CHILD_SESSION set saves no transcript: the conversation is gone when the tab closes
// (measured 2026-11-18 on 2.1.327). Your own settings (CLAUDE_CONFIG_DIR, CLAUDE_CODE_USE_BEDROCK…) stay.

const SESSION_VARIABLES: ReadonlySet<string> = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'CLAUDE_PLUGIN_DATA',
  'AI_AGENT',
  'CODEX_COMPANION_SESSION_ID'
])

/** `env` without the variables of a Claude Code session that started this process, and without unset values. */
export function withoutClaudeSession(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !SESSION_VARIABLES.has(k)) out[k] = v
  return out
}
