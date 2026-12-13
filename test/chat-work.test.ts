import { expect, it } from 'vitest'
import { claudeStep, codexAction, commandName, grokStep, statusOf } from '../src/main/chat/actions'
import { claudeChange, codexChanges, combine, projectPath } from '../src/main/chat/changes'
import { Conversation, narration } from '../src/main/chat/work'

it('counts cumulative edits per file, handles front matter, clips previews and masks sensitive lines',()=>{
  const [create,remove,update]=codexChanges('/edit',[
    {path:'a.md',kind:{type:'add'},diff:'--- title\nsecond\nprivate key = omitted\n'},
    {path:'b.md',kind:{type:'delete'},diff:'cut\n'},
    {path:'/edit/a.md',kind:{type:'update',move_path:'a.md'},diff:'@@ -1 +1 @@\n-cut\n+keep\n'}
  ])
  expect(create).toMatchObject({added:3,removed:0})
  expect(create?.preview).not.toContain('omitted')
  expect(remove).toMatchObject({added:0,removed:1})
  expect(combine(create!,update!)).toMatchObject({operation:'add',added:4,removed:1})
  expect(combine(update!,remove!)).toMatchObject({operation:'delete'})
  expect(claudeChange('clip.md',{type:'create',content:'line\n'.repeat(1000)})).toMatchObject({added:1000,clipped:true})
  expect(claudeChange('clip.md',{}).added).toBeUndefined()
  expect(codexChanges('/edit',[{path:'a',kind:{type:'update'},diff:'no changes'}])[0]?.added).toBeUndefined()
})
it('allows project paths and program names without copying script arguments',()=>{
  expect(projectPath('/edit','./clip one.mov')).toBe('clip one.mov')
  for(const path of ['~/.hidden','/elsewhere/a','../a','file:///foo','x\u202e.txt','.env','a\nb','']) {
    expect(projectPath('/edit',path)).toBeUndefined()
  }
  expect(commandName("/bin/zsh -lc 'pwd; ls -lh; /usr/bin/ffmpeg -i clip'")).toBe('pwd · ls · ffmpeg')
  expect(commandName('git diff -- hidden')).toBe('git diff')
  expect(commandName('unknown private')).toBe('a command')
  expect(commandName({})).toBe('a command')
  expect(statusOf('declined')).toBe('declined')
  for(const type of ['webSearch','mcpToolCall','dynamicToolCall','imageView','imageGeneration','plan','subAgentActivity']) {
    expect(codexAction('/edit',{type,arguments:'hidden'})?.step.text).toBeTruthy()
  }
  for(const type of ['search','listFiles']) expect(codexAction('/edit',{type:'commandExecution',commandActions:[{type}]})?.step).toBeDefined()
  for(const name of ['Edit','Bash','Agent','Glob','WebFetch','Task','mcp__editor__get_frame','Other']) {
    expect(claudeStep('/edit',{name,input:{command:'bad hidden'}})?.text).not.toContain('hidden')
  }
  for(const kind of ['execute','edit','search','other']) expect(grokStep('/edit',{kind}).text).toBeTruthy()
})
it('bounds steps, separates requests, deduplicates calls and merges confirmed edits',()=>{
  const log=new Conversation()
  log.start({id:'1',role:'user',text:'Go'})
  log.add({kind:'read',text:'input'},'tool')
  log.result('tool','completed')
  log.add({kind:'read',text:'input'},'tool')
  log.start({id:'2',role:'user',text:'Again'})
  for(let i=0;i<150;i++) log.add(narration('step '+i))
  for(let i=0;i<52;i++) log.edit(claudeChange(i+'.txt',{type:'create',content:'x'.repeat(20)+'\n'}))
  log.edit(claudeChange('0.txt',{structuredPatch:[{lines:['-old','+new']}]}))
  const [a,b]=log.read()
  expect(a?.work?.steps).toHaveLength(1)
  expect(b?.work?.steps.at(-1)?.text).toBe('step 149')
  expect(b?.work?.truncated).toBe(true)
  expect(b?.work?.filesTruncated).toBe(true)
  expect(b?.work?.files[0]).toMatchObject({added:2,removed:1})
})
