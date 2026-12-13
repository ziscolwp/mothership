import { pictureLinks, picturePath } from '../../shared/pictureLinks'
import { imageName } from '../imageBridge'

type Span = { readonly kind:'bold'|'code'|'text'|'italic'; readonly text:string }
  | { readonly kind:'link'|'image'|'file'; readonly text:string; readonly target:string }
type Block = { readonly kind:'paragraph'|'code'|'heading'; readonly text:string }
  | { readonly kind:'bullets'|'numbers'; readonly items:readonly string[] }

/** Plain React nodes only. No HTML interpretation, remote images or file URL navigation. */
function action(label: string, target: string, linked = false): Span | null {
  if (target.length > 4096) return null
  if (linked && target.startsWith('<') && target.endsWith('>')) target=target.slice(1,-1)
  if (/^https?:\/\//i.test(target)) {
    try {
      const url = new URL(target)
      if (!url.username && !url.password) return {kind:'link',text:label,target}
    } catch { /* Leave malformed links as text. */ }
    return null
  }
  let path = target
  try { path = decodeURIComponent(target) } catch { /* Literal percent in a file name. */ }
  const image = picturePath(path)
  if (image) return {kind:'image',text:label,target:image}
  if (!linked) return null
  const file = path.replace(/^file:\/\/(?:localhost)?(?=\/)/i,'').replace(/#L\d+(?:-L?\d+)?$/,'').replace(/^\.\//,'')
  if (/(?:^|\/)\.|^\/\/|^~|:|[\x00-\x1f]/.test(file) || !/\.[a-z0-9]{1,12}$/i.test(file)) return null
  return {kind:'file',text:label,target:file}
}

// Accept one level of paired parentheses in deliverable names such as "Cut (final).blend".
const inline = /!?\[([^\]\n]{1,256})\]\((<[^>\n]{1,4094}>|(?:[^()\n]|\([^()\n]{0,512}\)){1,4096})\)|\*\*([^*\n]{1,1024})\*\*|\x60([^\x60\n]{1,2048})\x60|https?:\/\/[^\s<>"\x60]{1,4096}|(?:^|(?<=\s))\*([^*\n]{1,256})\*/gi
export function spans(text: string, plainText = false): Span[] {
  const result: Span[] = []
  function plain(raw: string): void {
    let pos = 0
    for (const { index, length, path } of pictureLinks(raw)) {
      if (index > pos) result.push({kind:'text',text:raw.slice(pos,index)})
      result.push({kind:'image',text:imageName(path),target:path})
      pos = index + length
    }
    if (pos < raw.length) result.push({kind:'text',text:raw.slice(pos)})
  }
  if (plainText) {
    plain(text)
    return result
  }
  let pos = 0
  for (const match of text.matchAll(inline)) {
    const [raw,label,target,bold,code,italic] = match
    plain(text.slice(pos,match.index))
    pos = match.index + raw.length
    if (code) result.push(action(imageName(code),code) ?? {kind:'code',text:code})
    else if (bold) result.push({kind:'bold',text:bold})
    else if (italic) result.push({kind:'italic',text:italic})
    else if (label && target) result.push(action(label,target,true) ?? {kind:'text',text:label})
    else {
      const url = raw.replace(/[.,;:!?)\]]+$/,'')
      result.push(action(url,url) ?? {kind:'text',text:url})
      pos -= raw.length - url.length
    }
  }
  plain(text.slice(pos))
  return result
}

export function blocks(text: string): Block[] {
  const result: Block[] = []
  let lines: string[] = []
  let kind: Block['kind'] = 'paragraph'
  let fence = ''
  function flush(): void {
    if (lines.length) result.push(kind === 'bullets' || kind === 'numbers'
      ? {kind,items:lines} : {kind,text:lines.join('\n')})
    lines = []
  }
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s*(\x60{3}|~~~)/.exec(line)?.[1]
    if (fence) {
      if (marker !== fence) lines.push(line)
      else { flush(); fence = '' }
      continue
    }
    if (marker) { flush(); fence = marker; kind = 'code'; continue }
    if (!line.trim()) { flush(); continue }
    const heading = /^#{1,6}\s+(.+)/.exec(line)?.[1]
    if (heading) { flush(); result.push({kind:'heading',text:heading}); continue }
    const item = /^\s*(?:([-*+])|\d{1,4}[.)])\s+(.+)/.exec(line)
    const next = item ? item[1] ? 'bullets' : 'numbers' : 'paragraph'
    if (next !== kind) flush()
    kind = next
    lines.push(item?.[2] ?? line)
  }
  flush()
  return result
}
