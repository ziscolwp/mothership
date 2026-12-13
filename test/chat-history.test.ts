import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendFile, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { LiveSession } from '../src/shared/types'
import { readChat } from '../src/main/chatHistory'

const id = '019abcde-1234-78aa-8abc-0123456789af'
const other = '019abcdf-1234-78aa-8abc-0123456789af'
const profileId = '12345678-abcd-4abc-8abc-123456789abc'
const cwd = '/workspace/first cut'
const base: LiveSession = {
  id: 't-01', seq: 1, claudeId: id, cwd, title: 'Trailer', firstPrompt: 'A first draft',
  name: null, state: 'needs-you', wait: 'turn', reason: null, startedAt: 10, changedAt: 20, exitCode: null
}
const codex = { ...base, provider: 'codex', profileId, linked: true } as const
const grok = { ...base, provider: 'grok' } as const
const line = (value: object) => JSON.stringify(value) + '\n'
let home: string
let claudeFile: string
let grokDir: string
let calls: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-'))
  for (const name of ['CLAUDE', 'GROK', 'CODEX']) vi.stubEnv('CLIENT_SESSIONS_' + name + '_DIR', join(home, 'default-' + name))
  vi.stubEnv('CLIENT_SESSIONS_CODEX', join(home, 'fake-codex.cjs'))
  claudeFile = join(home, 'default-CLAUDE', 'projects', 'workspace', id + '.jsonl')
  grokDir = join(home, 'default-GROK', 'sessions', encodeURIComponent(cwd), id)
  calls = join(home, 'requests')
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(home, { recursive: true, force: true })
})

const words = async (s: LiveSession) => (await readChat(home, s))?.map(({ role, text }) => [role, text])
const thread = { id, cwd, updatedAt: 500, source: 'cli' }

// Exercise acquire() across the real stdio boundary without running an installed assistant.
async function server(responses: Record<string, unknown>): Promise<void> {
  const dir = join(home, 'codex', profileId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(home, 'fake-codex.cjs'), `#!${process.execPath}
const fs = require('node:fs')
if (process.env.CODEX_HOME !== ${JSON.stringify(dir)}) process.exit(1)
const pages = ${JSON.stringify({ initialize: {}, 'thread/read': { thread }, ...responses })}
require('node:readline').createInterface({input: process.stdin}).on('line', raw => {
  const { id, method, params } = JSON.parse(raw)
  if (!id) return
  fs.appendFileSync(${JSON.stringify(calls)}, raw + '\\n')
  const page = pages[method]
  const result = Array.isArray(page) ? page[Number(params.cursor ?? 0)] : page
  console.log(JSON.stringify({id, result}))
})`, { mode: 0o700 })
}
const requests = async () => (await readFile(calls, 'utf8')).trim().split('\n').map(raw => JSON.parse(raw))

describe('Codex chat', () => {
  const ask = { type: 'userMessage', id: 'a', content: [
    { type: 'text', text: 'Draft a cut' }, { type: 'image', url: 'internal' }, { type: 'text', text: 'in blue.' }
  ] }
  const reply = { type: 'agentMessage', id: 'b', phase: 'final_answer', text: 'Here it is.\n\n**Ready**' }
  const noise = { type: 'commandExecution', id: 'c', text: 'command' }
  const wrapped = (item: object) => ({ turnId: 'turn', item })

  it('pages backward through tool activity and exposes only public turns from this account', async () => {
    await server({ 'thread/items/list': [
      { data: Array.from({length: 28}, () => wrapped(noise)), nextCursor: '1' },
      { data: [
        wrapped(reply), wrapped({ type: 'reasoning', text: 'private', id: 'r' }),
        wrapped({ ...reply, phase: 'commentary', id: 'd' }), wrapped(ask)
      ], nextCursor: '2' },
      { data: [wrapped(ask), { turnId: 'first', item: { ...reply, phase: null, text: 'Earlier reply.' } }] }
    ] })
    const chat = await readChat(home, { ...codex, stale: true })
    expect(chat?.map(m => [m.role, m.text])).toEqual([
      ['assistant', 'Earlier reply.'], ['user', 'Draft a cut\nin blue.'], ['assistant', reply.text]
    ])
    expect(new Set(chat?.map(m => m.id)).size).toBe(3)
    const sent = await requests()
    expect(sent.map(r => r.method)).toEqual(['initialize', 'thread/read', ...Array(3).fill('thread/items/list')])
    expect(sent.slice(1).every(r => r.params.threadId === id)).toBe(true)
    expect(sent.slice(2).every(r => r.params.sortDirection === 'desc' && r.params.limit <= 64)).toBe(true)
  })

  it('reads older paginated turns with more than 128 tools in a turn and breaks cursor cycles', async () => {
    await server({ 'thread/turns/list': [
      { data: [{ id: 'last', items: [ask, ...Array(150).fill(noise), reply] }], nextCursor: '1' },
      { data: [{ id: 'first', items: [ask, reply] }], nextCursor: '1' }
    ] })
    const pair = [['user', 'Draft a cut\nin blue.'], ['assistant', reply.text]]
    expect(await words(codex)).toEqual([...pair, ...pair])
    expect((await requests()).filter(r => r.method === 'thread/turns/list')).toHaveLength(2)
  })

  it('coalesces overlapping reads and ignores malformed or foreign messages in a large page', async () => {
    await server({ 'thread/items/list': { data: [
      wrapped({ ...reply, id: 'wrong', threadId: other }), { ...wrapped(ask), threadId: other },
      wrapped({ ...reply, phase: 'analysis', id: 'private' }), wrapped({ ...reply, id: null }),
      wrapped({ ...reply, id: 'empty', text: ' ' }), wrapped(reply),
      ...Array(160).fill(wrapped(noise)), wrapped(ask)
    ] } })
    const [first, second] = await Promise.all([words(codex), words(codex)])
    expect(first).toEqual([['user', 'Draft a cut\nin blue.'], ['assistant', reply.text]])
    expect(second).toEqual(first)
    expect((await requests()).filter(r => r.method === 'thread/read')).toHaveLength(1)
  })

  it.each([{ cwd: '/different' }, { id: other }, { source: 'exec' }])('rejects mismatched metadata %o before requesting messages', async change => {
    await server({ 'thread/read': { thread: { ...thread, ...change } } })
    expect(await readChat(home, codex)).toBeNull()
    expect((await requests()).map(r => r.method)).toEqual(['initialize', 'thread/read'])
  })

  it('distinguishes a new tab from an unavailable provider and never queries an unlinked ID', async () => {
    await server({})
    expect(await readChat(home, { ...codex, linked: false, title: null, firstPrompt: null, state: 'ready' })).toEqual([])
    expect(await readChat(home, { ...codex, linked: false })).toBeNull()
    expect(await readChat(home, { ...codex, claudeId: '../' + id })).toBeNull()
    expect(await readChat(home, { ...codex, profileId: '../other' })).toBeNull()
    await expect(readFile(calls, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readChat(home, codex)).toBeNull()
  })
})

const claude = (type: string, content: unknown, extra: object = {}) => line({
  type, cwd, sessionId: id, message: { role: type, content }, ...extra
})
const text = (text: string) => ({ type: 'text', text })

describe('Claude chat', () => {
  it('keeps full prompts and replies for older hosts, omitting private, synthetic and tool messages', async () => {
    await mkdir(dirname(claudeFile), { recursive: true })
    const time = '2026-04-05T18:00:00Z'
    await writeFile(claudeFile, [
      'broken\n', claude('user', '<command-name>/clear</command-name>'),
      claude('user', 'internal', { isMeta: true }), claude('user', 'summary', { isCompactSummary: true }),
      claude('user', 'other', { sessionId: other }), claude('assistant', 'other', { cwd: '/different' }),
      claude('user', [text('Please\ncut this.'), { type: 'image' }], { timestamp: time }),
      claude('assistant', 'subagent', { isSidechain: true }), claude('system', 'system'),
      claude('assistant', 'provider failure', { isApiErrorMessage: true }),
      claude('assistant', [text('checking'), { type: 'tool_use' }]),
      claude('user', [{ type: 'tool_result', content: 'output' }, text('context')]),
      claude('assistant', [{ type: 'thinking', text: 'hidden' }, text('Done.'), text('See **clip**.')]),
      '{"type":'
    ].join(''))
    const chat = await readChat(home, { ...base, stale: true })
    expect(chat).toMatchObject([
      { role: 'user', text: 'Please\ncut this.', at: Date.parse(time) },
      { role: 'assistant', text: 'Done.\nSee **clip**.' }
    ])
    await appendFile(claudeFile, '\n' + claude('user', 'Next cut'))
    const next = await readChat(home, base)
    expect(next?.slice(0, 2)).toEqual(chat)
    expect(next?.at(-1)?.text).toEqual('Next cut')
  })

  it('returns only recent bounded messages even after a huge partial first line', async () => {
    await mkdir(dirname(claudeFile), { recursive: true })
    const history = Array.from({ length: 208 }, (_, i) => claude('user', 'Turn ' + i))
    await writeFile(claudeFile, 'x'.repeat(5_000_000) + '\n' + history.join('') + claude('assistant', 'end'.repeat(40_000)))
    const chat = await readChat(home, base)
    expect(chat?.length).toBeGreaterThan(2)
    expect(chat?.length).toBeLessThanOrEqual(100)
    expect(chat?.at(-2)?.text).toBe('Turn 207')
    expect(chat?.at(-1)?.text.length).toBeLessThanOrEqual(32768)
    expect(chat?.at(-1)?.text.endsWith('…')).toBe(true)
  })

  it('hides interrupt markers and preambles split from their tool call without dropping a later reply', async () => {
    await mkdir(dirname(claudeFile), { recursive: true })
    const block = (id: string, content: object) =>
      claude('assistant', '', { message: { role: 'assistant', id, content: [content] } })
    await writeFile(claudeFile, [
      claude('user', 'Check this'), block('turn1', text('I will look.')),
      block('turn1', { type: 'tool_use', input: 'internal' }),
      claude('user', '[Request interrupted by user for tool use]'),
      claude('assistant', 'child', { agent_id: 'child' }),
      claude('user', 'Try again'), block('turn2', text('All set.'))
    ].join(''))
    expect(await words(base)).toEqual([['user', 'Check this'], ['user', 'Try again'], ['assistant', 'All set.']])
  })

  it('uses the selected folder for legacy records, clips the overall payload, and rejects a linked ancestor', async () => {
    const path = join(home, 'default-CLAUDE', 'projects', '-workspace-first-cut', id + '.jsonl')
    await mkdir(dirname(path), { recursive: true })
    const legacy = line({ type: 'user', cwd, message: { content: 'First' } }) +
      line({ type: 'assistant', message: { role: 'assistant', content: 'Reply' } })
    await writeFile(path, legacy)
    expect(await words(base)).toEqual([['user', 'First'], ['assistant', 'Reply']])
    await appendFile(path, Array.from({ length: 30 }, (_, i) => claude('user', i + 'x'.repeat(30_000))).join(''))
    const messages = await readChat(home, base)
    expect(messages?.at(-1)?.text.startsWith('29')).toBe(true)
    expect(messages?.reduce((sum, entry) => sum + entry.text.length, 0)).toBeLessThanOrEqual(256 * 1024)
    await symlink(home, join(home, 'link'))
    vi.stubEnv('CLIENT_SESSIONS_CLAUDE_DIR', join(home, 'link', 'default-CLAUDE'))
    expect(await readChat(home, base)).toBeNull()
  })

  it('isolates profiles and rejects foreign folders, IDs, symlinked files and project directories', async () => {
    const path = join(home, 'claude', profileId, 'projects', 'work', id + '.jsonl')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, claude('user', 'Mine'))
    const session = { ...base, provider: 'claude', profileId } as const
    expect(await words(session)).toEqual([['user', 'Mine']])
    expect(await readChat(home, { ...session, cwd: '/other' })).toBeNull()
    expect(await readChat(home, { ...session, claudeId: '../../' + id })).toBeNull()
    expect(await readChat(home, base)).toBeNull()
    expect(await readChat(home, { ...base, firstPrompt: null, title: null, state: 'ready' })).toEqual([])
    await mkdir(dirname(claudeFile), { recursive: true })
    await symlink(path, claudeFile)
    expect(await readChat(home, base)).toBeNull()
    await rename(dirname(claudeFile), join(home, 'old'))
    await symlink(dirname(path), dirname(claudeFile))
    expect(await readChat(home, base)).toBeNull()
  })
})

describe('Grok chat', () => {
  const summary = { info: { id, cwd }, num_messages: 2 }
  const update = (sessionUpdate: string, value: string, extra: object = {}, sessionId = id) =>
    line({ method: 'session/update', params: { sessionId, update: { sessionUpdate, content: text(value), ...extra } } })

  it('joins visible chunks, drops private events and preambles, and displays a completed answer once', async () => {
    await mkdir(grokDir, { recursive: true })
    await writeFile(join(grokDir, 'summary.json'), JSON.stringify(summary))
    await writeFile(join(grokDir, 'updates.jsonl'), [
      update('user_message_chunk', 'hidden', { _meta: { hostTurn: true } }),
      update('agent_message_chunk', 'hidden answer'),
      update('turn_completed', '', { agent_result: 'hidden result' }),
      update('user_message_chunk', 'wrong', {}, other),
      update('user_message_chunk', 'Make '), update('user_message_chunk', 'a clip'),
      update('agent_message_chunk', 'checking'), update('tool_call', 'internal'),
      update('agent_thought_chunk', 'private'), update('agent_message_chunk', 'partial'),
      update('turn_completed', '', { agent_result: 'Your clip 🎬' }),
      update('user_message_chunk', 'Thanks'), update('agent_message_chunk', 'You '),
      update('agent_message_chunk', 'are welcome.'), update('turn_completed', ''),
      update('user_message_chunk', 'More'), update('agent_message_chunk', 'In progress.')
    ].join(''))
    expect(await words(grok)).toEqual([
      ['user', 'Make a clip'], ['assistant', 'Your clip 🎬'],
      ['user', 'Thanks'], ['assistant', 'You are welcome.'], ['user', 'More'], ['assistant', 'In progress.']
    ])
  })

  it('can show a first live turn before a summary exists, without replaying errors or hidden results', async () => {
    await mkdir(grokDir, { recursive: true })
    await writeFile(join(grokDir, 'updates.jsonl'), [
      update('user_message_chunk', 'First'),
      update('turn_completed', '', { agent_result: 'internal error', stop_reason: 'error' }),
      update('user_message_chunk', 'Second'),
      update('agent_message_chunk', 'Working')
    ].join(''))
    const first = { ...grok, state: 'working', linked: false, title: null } as const
    expect(await words(first)).toEqual([['user', 'First'], ['user', 'Second'], ['assistant', 'Working']])
    expect(await readChat(home, { ...first, linked: true })).toBeNull()
  })

  it('rejects mismatching summaries and symlinks into another profile', async () => {
    await mkdir(grokDir, { recursive: true })
    const file = join(grokDir, 'updates.jsonl')
    const info = join(grokDir, 'summary.json')
    await writeFile(info, JSON.stringify({ ...summary, info: { id: other, cwd } }))
    await writeFile(file, update('user_message_chunk', 'hidden'))
    expect(await readChat(home, grok)).toBeNull()
    await writeFile(info, JSON.stringify(summary))
    await rename(file, join(home, 'outside'))
    await symlink(join(home, 'outside'), file)
    expect(await readChat(home, grok)).toBeNull()
  })
})

describe('work in the conversation', () => {
  const user = {id:'a',type:'userMessage',content:[text('Check the intro')]}
  const reply = {id:'z',type:'agentMessage',phase:'final_answer',text:'Ready.'}
  const wrap = (item:object, at:number, turnId='one') => ({turnId, item, startedAtMs:at, completedAtMs:at+10})
  const note = {type:'agentMessage',phase:'commentary',id:'b',text:'I’ll check the audio.'}
  const change = {type:'fileChange',status:'completed',id:'f',changes:[
    {path:cwd+'/audio/cue.py',kind:{type:'update'},diff:'--- a/audio/cue.py\n+++ b/audio/cue.py\n@@ -1 +1,2 @@\n-old\n+new\n+line\n'},
    {path:'main.py',kind:{type:'add'},diff:'first\nsecond\n'},
    {path:'../other/file',kind:{type:'delete'},diff:'private'},
    {path:'.env',kind:{type:'add'},diff:'private'}
  ]}
  it('binds public updates and confirmed edits to the correct Codex reply across pages',async()=>{
    await server({'thread/items/list':[
      {data:[wrap(reply,53000),wrap(change,46000),
        wrap({...change,id:'x',status:'failed',changes:[{path:'skip.py',diff:'private'}]},45000),
        wrap({type:'commandExecution',id:'run',command:"/bin/zsh -lc 'npm test'",status:'completed',aggregatedOutput:'private'},44000)],nextCursor:'1'},
      {data:[wrap(change,46000),wrap({type:'reasoning',id:'secret',text:'private'},33000),wrap(note,28000),
        wrap({...note,id:'bad',threadId:other,text:'private'},20000),wrap(user,1000),
        wrap(reply,900,'first'),wrap(user,100,'first')]}
    ]})
    const chat=await readChat(home,codex)
    expect(chat?.map(m=>m.text)).toEqual(['Check the intro','Ready.','Check the intro','Ready.'])
    expect(chat?.at(-1)?.work).toMatchObject({
      durationMs:52010,
      steps:[{kind:'note',text:note.text},{kind:'command',text:'npm test',status:'completed'},
        {kind:'edit',status:'failed'},{kind:'edit',status:'completed'}],
      files:[{path:'audio/cue.py',added:2,removed:1,preview:'-old\n+new\n+line'},{path:'main.py',added:2,removed:0}]
    })
    expect(chat?.[1]?.work?.steps).toBeUndefined()
    expect(JSON.stringify(chat)).not.toMatch(/private|\.env|skip.py|aggregatedOutput/)
  })
  it('shows a running turn with commentary, tool names and no raw arguments or premature edits',async()=>{
    await server({'thread/turns/list':{data:[{id:'one',startedAt:111,items:[user,note,
      {id:'read',type:'commandExecution',commandActions:[{type:'read',path:cwd+'/intro.md'}],command:'private'},
      {id:'cmd',type:'commandExecution',status:'inProgress',command:'curl -H private'},
      {id:'tool',type:'mcpToolCall',server:'context7',tool:'query_docs',arguments:'private'},
      {id:'agent',type:'collabAgentToolCall',tool:'spawnAgent',prompt:'private'},
      {...change,status:'inProgress'}]}]}})
    const chat=await readChat(home,codex)
    expect(chat).toHaveLength(1)
    expect(chat?.[0]?.work).toMatchObject({steps:[{kind:'note'},
      {text:'intro.md',kind:'read'},{text:'curl',kind:'command',status:'running'},
      {text:'context7 · query docs'},{kind:'agent'},{kind:'edit',status:'running'}],files:[]})
    expect(JSON.stringify(chat)).not.toMatch(/private|\+new/)
  })
  it('keeps the latest bounded work for a clipped turn even when its prompt is off the page',async()=>{
    const data=Array.from({length:240},(_,i)=>wrap({...note,id:String(i),text:i+'x'.repeat(8000)},500-i))
    await server({'thread/items/list':{data}})
    const chat=await readChat(home,codex)
    expect(chat?.at(-1)?.work?.steps.at(-1)?.text).toMatch(/^0x/)
    expect(chat?.at(-1)?.work?.truncated).toBe(true)
    expect(JSON.stringify(chat).length).toBeLessThan(128*1024)
  })
  it('joins Claude split narration with tool results by ID, excluding failed edits and sidechains',async()=>{
    await mkdir(dirname(claudeFile), {recursive:true})
    const tool=(id:string,name:string,path:string)=>({type:'tool_use',name,id,input:{file_path:path,content:'private'}})
    const result=(id:string,is_error=false)=>[{type:'tool_result',tool_use_id:id,is_error,content:'private'}]
    await writeFile(claudeFile,[
      claude('user','Check this',{timestamp:'2026-01-01T00:00:00Z'}),
      claude('assistant','',{message:{id:'m',content:[text('I’m fixing the cut.')]}}),
      claude('assistant','',{message:{id:'m',content:[tool('r','Read',cwd+'/intro.md')]}}),
      claude('user',result('r')),
      claude('assistant',[tool('x','Write','skip.py'),tool('a','Edit','cue.py')]),
      claude('assistant',[text('private'),tool('b','Write','side.py')],{isSidechain:true}),
      claude('user',result('x',true)),
      claude('user',result('a'),{toolUseResult:{structuredPatch:[{lines:[' header','-old','+new']}]}}),
      claude('user',result('a'),{toolUseResult:{structuredPatch:[{lines:[' header','-old','+new']}]}}),
      claude('assistant','Ready.',{timestamp:'2026-01-01T00:00:27Z'})
    ].join(''))
    const chat=await readChat(home,base)
    expect(chat?.map(m=>m.text)).toEqual(['Check this','Ready.'])
    expect(chat?.[1]?.work).toMatchObject({durationMs:27000,
      steps:[{kind:'note',text:'I’m fixing the cut.'},{kind:'read',text:'intro.md'},{status:'failed'},{status:'completed'}],
      files:[{path:'cue.py',added:1,removed:1,preview:'-old\n+new'}]})
    expect(JSON.stringify(chat)).not.toMatch(/private|side.py/)
  })
  it('keeps visible Grok activity, deduplicating updates and ignoring hidden chunks',async()=>{
    await mkdir(grokDir,{recursive:true})
    await writeFile(join(grokDir,'summary.json'), JSON.stringify({info:{id,cwd},num_messages:2}))
    const part = (sessionUpdate:string, value:string, extra={}) => line({sessionId:id,update:{sessionUpdate,content:text(value),...extra}})
    await writeFile(join(grokDir,'updates.jsonl'),[
      part('user_message_chunk','Check'),part('agent_message_chunk','Checking the clip.'),
      part('tool_call','private',{kind:'read',toolCallId:'a',locations:[{path:'clip.mov'}]}),
      part('tool_call_update','private',{toolCallId:'a',status:'completed'}),
      part('agent_thought_chunk','private'),part('turn_completed','',{agent_result:'Done'})
    ].join(''))
    const chat=await readChat(home,grok)
    expect(chat?.[1]?.work?.steps).toMatchObject([{kind:'note',text:'Checking the clip.'},{kind:'read',text:'clip.mov',status:'completed'}])
    expect(JSON.stringify(chat)).not.toContain('private')
  })
})

it('keeps long Claude answer chunks together and drops a mismatched patch',async()=>{
  await mkdir(dirname(claudeFile),{recursive:true})
  const long='Part one. '.repeat(320).trim()
  const block=(content:object,stop_reason?:string)=>claude('assistant','',{message:{id:'r',content:[content],stop_reason}})
  await writeFile(claudeFile,[
    claude('user','Check'),
    claude('assistant',[{type:'tool_use',id:'x',name:'Write',input:{file_path:'intro.md'}}]),
    claude('user',[{type:'tool_result',tool_use_id:'x'}],{toolUseResult:{filePath:'../private',type:'create',content:'hidden'}}),
    block(text(long)),block(text('Part two.'),'end_turn')
  ].join(''))
  const chat=await readChat(home,base)
  expect(chat?.at(-1)?.text).toEqual(long+'\nPart two.')
  expect(JSON.stringify(chat)).not.toMatch(/hidden|private/)
})

it('keeps Grok answer chunks intact across late completion events',async()=>{
  await mkdir(grokDir,{recursive:true})
  const part = (sessionUpdate:string,value:string,extra={})=>line({sessionId:id,update:{sessionUpdate,content:text(value),...extra}})
  await writeFile(join(grokDir,'updates.jsonl'),[
    part('user_message_chunk','Check'),part('tool_call','',{kind:'read',toolCallId:'1'}),
    part('agent_message_chunk','All '),part('tool_call_update','',{toolCallId:'1',status:'completed'}),
    part('agent_message_chunk','done.'),part('turn_completed','')
  ].join(''))
  const chat=await readChat(home,{...grok,linked:false,state:'working'})
  expect(chat?.at(-1)?.text).toBe('All done.')
})
