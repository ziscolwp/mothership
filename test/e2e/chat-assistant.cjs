// A real PTY with the small part of the Codex protocol used by the Chat screen.
// Only run in a temporary test profile.
const fs = require('node:fs')
const path = require('node:path')
const { CODEX_HOME: home } = process.env
if (!home || !fs.existsSync(path.join(home, 'fixture'))) process.exit(1)
const file = path.join(home, 'thread.json')
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
const write = data => fs.writeFileSync(file, JSON.stringify(data))
if (process.argv[2] === 'app-server') {
  const lines = require('node:readline').createInterface({ input: process.stdin })
  lines.on('line', line => {
    const { id, method } = JSON.parse(line)
    if (!id) return
    const { thread, items } = read()
    const result = {
      initialize: {}, 'thread/list': { data: [thread] }, 'thread/read': { thread },
      'thread/items/list': { data: [...items].reverse(), nextCursor: null },
      'thread/turns/list': { data: [{id:'test', items:items.map(i=>i.item)}], nextCursor:null },
      'account/read': {account:{type:'chatgpt',planType:'pro'}}
    }[method]
    console.log(JSON.stringify({ id, result: result ?? {} }))
  })
} else if (process.argv.includes('--no-daemon')) {
  process.stdin.setRawMode(true)
  process.stdin.setEncoding('utf8')
  const output = text => process.stdout.write(text)
  const id = process.argv.includes('resume') ? read().thread.id : '6218a690-f082-4b96-ba15-9f12f159dbde'
  const title = state => output('\x1b]0;' + (state === 'ask' ? '[ ! ] Action Required | ' : '') +
    'codex | ' + id + ' | ' + (state === 'ask' ? 'Waiting' : state) + '\x07')
  const screen = () => output('\x1b[?2004h\x1b[2J\x1b[H3 tool calls\r\n\r\n› \x1b[2mAsk Codex to do anything\x1b[0m\r\n\r\n? for shortcuts\x1b[3;3H')
  const append = item => {
    const { thread, items } = read()
    write({ thread: { ...thread, updatedAt: thread.updatedAt + 1 },
      items: [...items, { turnId: 'test', startedAtMs:Date.now(), item: { id:String(items.length+1), ...item } }] })
  }
  let buffer = ''
  let asking = false
  const done = text => {
    append({ type:'agentMessage', phase:'final_answer', text })
    screen()
    title('Ready')
  }
  screen()
  title('Ready')
  process.stdin.on('data', data => {
    if (data === '\x1b') return done('Stopped the review.')
    if (asking) {
      if (data.startsWith('n')) {
        asking = false
        title('Working')
        setTimeout(() => done('I left the file alone.'), 300)
      }
      return
    }
    buffer += data
    if (!buffer.endsWith('\r')) return
    const pasted = /^\x1b\[200~([\s\S]+)\x1b\[201~\r$/.exec(buffer)
    buffer = ''
    if (!pasted) return
    const text = pasted[1].replaceAll('\r','\n')
    append({ type:'userMessage', content:[{type:'text',text}] })
    title('Working')
    if (text === 'Ask first') {
      asking = true
      setTimeout(() => {
        title('ask')
        output('\x1b[2J\x1b[HAllow this change? [y/n]')
      }, 250)
    } else if (text !== 'Keep working') {
      append({type:'agentMessage',phase:'commentary',text:'I’m checking the intro against the narration and listening for overlapping clips.'})
      append({type:'reasoning',text:'private notes'})
      append({type:'commandExecution',commandActions:[{type:'read',path:'audio/timing.ts'}],status:'completed'})
      append({type:'commandExecution',command:'ffprobe intro.wav',status:'completed'})
      append({type:'commandExecution',command:'ffmpeg -i intro.wav',status:'inProgress',aggregatedOutput:'never display this'})
      setTimeout(() => {
        const fixture=read()
        fixture.items.at(-1).item.status='completed'
        write(fixture)
        done('I checked the **audio** again. It plays cleanly.')
      }, 4700)
    }
  })
} else process.exit(1)
