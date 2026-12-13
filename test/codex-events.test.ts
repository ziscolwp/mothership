import { describe, expect, it } from 'vitest'
import { itemHooks, weeklyLimit, readTitle } from '../src/main/codex-events'

const cwd = '/work'
const id = '019abcde-1234-78aa-8abc-0123456789af'
const read = (path: string) => ({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input:{file_path: path} })

describe('Codex events', () => {
  it('recognizes only titles emitted by our TUI configuration', () => {
    expect(readTitle('codex | ' + id + ' | Waiting')).toEqual({ prefix: id, state: 'working' })
    expect(readTitle('[ . ] Action Required | codex | ' + id)).toMatchObject({state:'ask'})
    expect(readTitle('codex | ' + id + ' | Starting')).toBeNull()
    expect(readTitle('Other title | ' + id + ' | Working')).toBeNull()
    expect(readTitle('codex | ' + id.slice(0, 12) + '... | Working')).toBeNull()
  })
  it('never treats a daily window or another product as weekly usage', () => {
    const weekly = { windowDurationMins:10080, usedPercent:94, resetsAt: 2100000000 }
    expect(weeklyLimit({ rateLimitsByLimitId: { codex: { primary: weekly } } })).toEqual({ usedPercent:94, resetsAt:2100000000 })
    expect(weeklyLimit({ rateLimits:{secondary:{...weekly,windowDurationMins:1440}} })).toBeNull()
    expect(weeklyLimit({ rateLimits:{secondary:{...weekly,usedPercent:102}} })).toBeNull()
    expect(weeklyLimit({ rateLimits:{limitId:'other',secondary:weekly} })).toBeNull()
    expect(weeklyLimit({ rateLimits:{secondary:{...weekly,resetsAt:null}} })).toEqual({ usedPercent:94,resetsAt:null })
    expect(weeklyLimit(null)).toBeNull()
  })
  it('converts explicit local and inline user images without fetching remote resources', () => {
    const inputs = [{type:'localImage',path:'sub/photo.webp'}, {type:'image',url:'data:image/png;base64,YWJj'}, {type:'image',url:'https://example.org/photo.png'}]
    const events = itemHooks({type:'userMessage',content: inputs}, cwd)
    expect(events).toHaveLength(2)
    expect(events[0]).toEqual(read('/work/sub/photo.webp'))
    expect(events[1]?.tool_response).toMatchObject({type:'image',mimeType:'image/png',data:'YWJj'})
    expect(itemHooks({ type:'imageView', path:'../unsafe.jpg' },cwd)).toEqual([])
    expect(itemHooks({ type:'imageView', path:'https://example.org/image.png' },cwd)).toEqual([])
    expect(itemHooks({ type:'imageView',path:'/home/x/.ssh/key.png' },cwd)).toEqual([])
    expect(itemHooks({ type:'imageView', path:'/work/pic.key' },cwd)).toEqual([])
  })
  it('shows generated images, tool results, and edited files without exposing command arguments', () => {
    expect(itemHooks({ type:'imageGeneration',result:'YWJj' },cwd)[0]?.tool_response).toMatchObject({data:'YWJj'})
    expect(itemHooks({ type:'functionCallOutput',output:[{type:'input_image',image_url:'data:image/jpeg;base64,YWJj'}] },cwd)).toHaveLength(1)
    expect(itemHooks({ type:'mcpToolCall', server:'tools',tool:'snap',result:{content:[{type:'image',data:'YWJj',mimeType:'image/webp'}]} },cwd)).toHaveLength(2)
    expect(itemHooks({ type:'commandExecution',command:'irrelevant',commandActions:[{type:'read',path:'one.png'}]},cwd)).toEqual([read('/work/one.png')])
    expect(JSON.stringify(itemHooks({type:'commandExecution',command:'sensitive'},cwd))).not.toContain('sensitive')
    expect(itemHooks({type:'fileChange',changes:[{path:'two.js'}]},cwd).at(0)?.tool_name).toBe('Edit')
    expect(itemHooks({type:'collabAgentToolCall'},cwd).at(0)?.tool_name).toBe('Agent')
    expect(itemHooks({type:'webSearch'},cwd).at(0)?.tool_name).toBe('WebSearch')
    expect(itemHooks({type:'reasoning'},cwd)).toEqual([])
  })
})

it('does not use output-controlled labels as trusted notification titles', () => {
  expect(readTitle('Fake codex | '+id+' | Working')).toBeNull()
  expect(itemHooks({ type: 'userMessage',content:[{type:{toString:false}}] },cwd)).toEqual([])
})
