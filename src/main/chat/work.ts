import type { ChatChange, ChatMessage, ChatStep, ChatWork } from '../../shared/chat'
import { combine } from './changes'

export interface Action {
  readonly step: ChatStep
  readonly files?: readonly ChatChange[]
}

export const recordedTime = (raw: unknown): number | undefined =>
  typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0 && raw < 8640000000000000 ? raw : undefined

export function narration(value: string, at?: number): ChatStep {
  const text = value.trim()
  return {kind:'note',text:text.length > 2048 ? text.slice(0,2047)+'…' : text,at}
}

/** Build one chronological request at a time. A new prompt or native turn is a hard boundary. */
export class Conversation {
  private readonly messages: ChatMessage[] = []
  private readonly steps: ChatStep[] = []
  private readonly files = new Map<string, ChatChange>()
  private readonly calls = new Map<string, ChatStep>()
  private prompt?: ChatMessage
  private clipped = false
  private filesClipped = false

  start(message: ChatMessage): void {
    this.finish()
    this.prompt = message
    this.messages.push(message)
  }

  add(step: ChatStep, call?: string): void {
    if (!step.text || (call && this.calls.has(call))) return
    this.steps.push(step)
    if (call) this.calls.set(call,step)
    if (this.steps.length > 120) {
      this.clipped = true
      this.steps.shift()
    }
  }

  result(call: string, status: ChatStep['status']): ChatStep | undefined {
    const step = this.calls.get(call)
    if (!step) return
    if (!status || (step.status && step.status !== 'running')) return step
    const index = this.steps.indexOf(step)
    const updated = {...step,status}
    if (index >= 0) this.steps[index] = updated
    this.calls.set(call,updated)
    return step
  }

  edit(change: ChatChange): void {
    const previous = this.files.get(change.path)
    if (!previous && this.files.size >= 48) { this.filesClipped = true; return }
    this.files.set(change.path,previous ? combine(previous,change) : change)
  }

  finish(answer?: ChatMessage): void {
    const ms = answer?.at && this.prompt?.at ? answer.at - this.prompt.at : 0
    let work: ChatWork | undefined
    if (this.steps.length || this.files.size || ms >= 1000) {
      // Limit the projection independently of the message budget, newest steps first.
      let bytes = 48 * 1024
      let from = this.steps.length
      while (from && (bytes -= JSON.stringify(this.steps[from-1]).length + 1) >= 0) from--
      const files: ChatChange[] = []
      let room = 32 * 1024
      for (const change of this.files.values()) {
        room -= JSON.stringify(change.preview ?? '').length
        files.push(room < 0 ? {...change,preview:undefined,clipped:true} : change)
      }
      work = { steps:this.steps.slice(from), files, ...(ms > 0 && {durationMs:ms}),
        ...((this.filesClipped || (!this.prompt && files.length > 0)) && {filesTruncated:true}),
        ...((this.clipped || from > 0 || !this.prompt) && {truncated:true}) }
    }
    if (answer) this.messages.push(work ? {...answer,work} : answer)
    else if (work && this.prompt) this.messages[this.messages.length-1] = {...this.prompt,work}
    else if (work) this.messages.push({id:'work-'+this.messages.length,role:'assistant',text:'',work})
    this.prompt = undefined
    this.clipped = false
    this.filesClipped = false
    this.steps.length = 0
    this.files.clear()
    this.calls.clear()
  }

  read(): ChatMessage[] {
    this.finish()
    return this.messages
  }
}
