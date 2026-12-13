// Sessions must not inherit the variables of a Claude Code session that started the app or its host:
// with CLAUDE_CODE_CHILD_SESSION set, a new Claude saves no transcript (measured 2026-11-18, 2.1.327).

import { describe, expect, it } from 'vitest'
import { withoutClaudeSession } from '../src/main/claude-env'

describe('withoutClaudeSession', () => {
  const inherited = {
    PATH: '/usr/bin',
    HOME: '/Users/me',
    CLAUDE_CONFIG_DIR: '/Users/me/.claude',
    CLAUDECODE: '1',
    CLAUDE_CODE_CHILD_SESSION: '1',
    CLAUDE_CODE_CHILD_NOTES_DIR: '/tmp/x',
    CLAUDE_CODE_SESSION_ID: '51fc7f3e-1b11-44ac-8a65-f22846d07ea3',
    CLAUDE_CODE_ENTRYPOINT: 'cli',
    CLAUDE_CODE_EXECPATH: '/opt/claude',
    CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/s',
    CLAUDE_CODE_MESSAGING_TOKEN: 'abc',
    CLAUDE_CODE_SESSION_ATTENDED: '1',
    CLAUDE_PID: '41861',
    CLAUDE_EFFORT: 'high',
    CLAUDE_PLUGIN_DATA: '/x',
    AI_AGENT: 'claude-code_2-1-326_agent',
    CODEX_COMPANION_SESSION_ID: 'e186'
  }

  it("drops the parent session's variables", () => {
    expect(withoutClaudeSession(inherited)).toEqual({ PATH: '/usr/bin', HOME: '/Users/me', CLAUDE_CONFIG_DIR: '/Users/me/.claude' })
  })

  it('keeps your own Claude settings and skips unset values', () => {
    expect(withoutClaudeSession({ CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'x', EMPTY: undefined })).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'x' })
  })
})
