import { describe, expect, it } from 'vitest'
import { describeTool, endsOnQuestion, imageOf, imagesIn, leftRunning, questionOf, saidOf, waitingOn } from '../src/shared/activity'

describe('what a tool call reads as', () => {
  it('says what runs, in one line', () => {
    expect(describeTool('Bash', { command: 'npm test -- --run', description: 'Run the tests' })).toBe('Running Run the tests')
    expect(describeTool('Bash', { command: 'ls\n-la' })).toBe('Running ls -la')
    expect(describeTool('Read', { file_path: '/a/b/grid 2.png' })).toBe('Reading grid 2.png')
    expect(describeTool('Edit', { file_path: '/a/keep_spec.py' })).toBe('Editing keep_spec.py')
    expect(describeTool('Agent', { description: 'Render final v8', subagent_type: 'general-purpose' })).toBe('Agent: Render final v8')
    expect(describeTool('mcp__premiere-pro__set_playhead_position')).toBe('premiere-pro: set playhead position')
    expect(describeTool('mcp__claude_ai_Magnific__images_generate')).toBe('Magnific: images generate')
    expect(describeTool('SomethingNew')).toBe('SomethingNew')
    expect(describeTool('Bash', { command: 'x'.repeat(400) }).length).toBeLessThanOrEqual(120)
  })

  it('knows a picture being opened, and the question being asked', () => {
    expect(imageOf('Read', { file_path: '/a/shot.PNG' })).toBe('/a/shot.PNG')
    expect(imageOf('Read', { file_path: '/a/notes.md' })).toBeNull()
    expect(imageOf('Edit', { file_path: '/a/shot.png' })).toBeNull()
    expect(questionOf({ questions: [{ question: 'Which   cut?' }] })).toBe('Which cut?')
    expect(questionOf({})).toBeNull()
  })
})

describe('what Claude last said', () => {
  it('is how it opens, without the markdown', () => {
    expect(saidOf('## Done\n\n**Half done.** The `status bar` is cut.\n\n- more')).toBe('Done')
    expect(saidOf('Half done. The status bar is cut out.\n\nIt is the same length.')).toBe('Half done. The status bar is cut out.')
    expect(saidOf('')).toBeNull()
    expect(saidOf(undefined)).toBeNull()
  })

  it('is its question when it ends on one', () => {
    const message = 'Premiere still has video 5 open.\n\nShould I open "August Video 1.prproj" and place it?\n'
    expect(endsOnQuestion(message)).toBe(true)
    expect(saidOf(message)).toBe('Should I open "August Video 1.prproj" and place it?')
    expect(endsOnQuestion('Is it done? Yes, all of it.')).toBe(false)
    expect(endsOnQuestion('Done.\n\n---\n')).toBe(false)
    expect(endsOnQuestion(undefined)).toBe(false)
  })
})

describe('background work at the end of a turn', () => {
  it('waits for agents, which report back', () => {
    expect(waitingOn([{ type: 'subagent', status: 'running', description: 'Rendering final v8', agent_type: 'general-purpose' }])).toBe('Waiting for 1 background agent: Rendering final v8')
    expect(waitingOn([{ type: 'subagent' }, { type: 'workflow', name: 'review' }])).toBe('Waiting for 2 background agents')
  })

  it('does not wait for a command left running, or for nothing', () => {
    expect(waitingOn([{ type: 'shell', description: 'remotion studio' }, { type: 'monitor' }])).toBeNull()
    expect(waitingOn([])).toBeNull()
    expect(waitingOn(undefined)).toBeNull()
    // An agent that just finished is still in its own list of what runs.
    expect(waitingOn([{ id: 'a1', type: 'subagent' }, { id: 'a2', type: 'subagent', description: 'Plates P2' }], 'a1')).toBe('Waiting for 1 background agent: Plates P2')
    expect(waitingOn([{ id: 'a1', type: 'subagent' }], 'a1')).toBeNull()
  })

  it('says what a finished turn leaves running that does not report back', () => {
    expect(leftRunning([{ type: 'shell' }])).toBe('1 command')
    expect(leftRunning([{ type: 'shell' }, { type: 'shell' }, { type: 'monitor' }, { type: 'subagent' }])).toBe('2 commands and 1 monitor')
    expect(leftRunning([{ type: 'shell' }, { type: 'monitor' }, { type: 'monitor' }, { type: 'something new' }])).toBe('1 command, 2 monitors and 1 task')
    expect(leftRunning([{ type: 'subagent' }])).toBeNull()
    expect(leftRunning(undefined)).toBeNull()
  })
})

describe('pictures in a tool answer', () => {
  it('finds both shapes, wherever they sit', () => {
    const mcp = [{ type: 'text', text: 'ok' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }]
    expect(imagesIn(mcp)).toEqual([{ mime: 'image/png', base64: 'AAAA' }])
    const api = { content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'BBBB' } }] }
    expect(imagesIn(api)).toEqual([{ mime: 'image/jpeg', base64: 'BBBB' }])
    expect(imagesIn({ type: 'image', file: { base64: 'CCCC', type: 'image/jpeg' } })).toEqual([])
    expect(imagesIn('just text')).toEqual([])
    expect(imagesIn(Array.from({ length: 9 }, () => ({ type: 'image', data: 'A', mimeType: 'image/png' })))).toHaveLength(4)
  })
})
