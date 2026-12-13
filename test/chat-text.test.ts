import { expect, it } from 'vitest'
import { blocks, spans } from '../src/renderer/chat/format'
import { blank, chatTab, forgetChat } from '../src/renderer/chat/memory'
import type { LiveSession } from '../src/shared/types'

it('keeps paragraphs and line breaks, groups numbered and bullet lists and preserves code',()=>{
  const value = '## Changes\n\nFirst line\nMore words\n- One\n* Two\n1. Three\n2) Four\n\n~~~js\n**plain**\n\nx\n~~~'
  expect(blocks(value)).toEqual([
    {kind:'heading',text:'Changes'}, {kind:'paragraph',text:'First line\nMore words'},
    {kind:'bullets',items:['One','Two']}, {kind:'numbers',items:['Three','Four']},
    {kind:'code',text:'**plain**\n\nx'}
  ])
  expect(blocks('~~~\nUnfinished')).toEqual([{kind:'code',text:'Unfinished'}])
})
it('turns Markdown into plain safe text and validated actions',()=>{
  expect(spans('See **this** [cut](http://localhost:3076/AnimationsOnly).')).toEqual([
    {kind:'text',text:'See '},{kind:'bold',text:'this'},{kind:'text',text:' '},
    {kind:'link',text:'cut',target:'http://localhost:3076/AnimationsOnly'},{kind:'text',text:'.'}
  ])
  expect(spans('[frame](Review%20frame.png)')).toEqual([{kind:'image',text:'frame',target:'Review frame.png'}])
  expect(spans('https://sample.test/preview.')).toEqual([{kind:'link',text:'https://sample.test/preview',target:'https://sample.test/preview'},{kind:'text',text:'.'}])
  expect(spans('open /tmp/Cut 1.png now')).toContainEqual({kind:'image',target:'/tmp/Cut 1.png',text:'Cut 1.png'})
  expect(spans('Run ' + String.fromCharCode(96) + 'x' + String.fromCharCode(96))).toContainEqual({kind:'code',text:'x'})
  expect(spans('[skip](javascript:run) <b>text</b> [file](file:///etc/hosts) [bad](https://) [bad](https://user:pass@example.com)')).toEqual(
    expect.arrayContaining([expect.objectContaining({kind:'text'})]))
  expect(spans('[skip](javascript:run) [x](data:text/html,foo) [file](file:///etc/hosts) [bad](https://) [bad](https://user:pass@example.com)').every(x=>x.kind==='text')).toBe(true)
})
it('keeps a draft when Codex links its first message, clears it on thread and tab changes',()=>{
  const s = {id:'t-1',claudeId:'temp',linked:false,provider:'codex'} as LiveSession
  chatTab(s).draft={text:'Follow up',files:[]}
  expect(chatTab({...s,id:'t-2'}).draft).toBe(blank)
  const linked={...s,linked:true,claudeId:'real'}
  expect(chatTab(linked).draft.text).toBe('Follow up')
  expect(chatTab({...linked,claudeId:'new'}).draft).toBe(blank)
  chatTab(linked).draft={text:'Done',files:[]}
  forgetChat(s.id)
  expect(chatTab(linked).draft).toBe(blank)
})

it('recognizes linked deliverables without interpreting inline code or remote file URLs',()=>{
  expect(spans('[Scene](Video (final).blend) [Review](<File (2).md>)')).toMatchObject([
    {kind:'file',target:'Video (final).blend'},{kind:'text'},{kind:'file',target:'File (2).md'}
  ])
  expect(spans('[Scene](cuts/Final%20edit.blend) [Notes](/edit/README.md#L20)')).toMatchObject([
    {kind:'file',target:'cuts/Final edit.blend'},{kind:'text'},{kind:'file',target:'/edit/README.md'}
  ])
  expect(spans('[remote](file://other/a.md) [skip](../a.txt) [secret](.env) [scheme](custom:run.sh)').every(s=>s.kind==='text')).toBe(true)
  expect(spans('`npm run build` `README.md`').some(s=>s.kind==='file')).toBe(false)
})
