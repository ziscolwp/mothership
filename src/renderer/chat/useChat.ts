import { useEffect, useRef, useState } from 'react'
import type { LiveSession } from '../../shared/types'
import type { ChatMessage } from '../../shared/chat'
import { canReply } from '../../shared/chatInput'
import { watchPrompt } from '../terminals'
import { chatTab } from './memory'
import { mergePending, shouldShowChat } from './prompt'

/** Attach the terminal before calling this hook. It keeps listening behind the chat. */
export function useChatMode(session: LiveSession) {
  const { id, provider = 'claude' } = session
  const tab = chatTab(session)
  const [manual, setManual] = useState(tab.terminal)
  const [prompt, setPrompt] = useState<boolean>()
  useEffect(() => {
    let last: boolean | undefined
    let timer: number | undefined
    const off = watchPrompt(id, provider, ready => {
      if (ready === last) return
      last = ready
      window.clearTimeout(timer)
      // Allow the CLI to draw its first screen or redraw after a resize.
      if (ready) setPrompt(true)
      else timer = window.setTimeout(() => setPrompt(false), 750)
    })
    return () => { off(); window.clearTimeout(timer) }
  }, [id,provider])
  const select = (terminal: boolean): void => {
    tab.terminal = terminal
    setManual(terminal)
  }
  const loading = !manual && ((prompt !== false && session.state === 'starting') ||
    (prompt === undefined && (canReply(session) || session.state === 'working')))
  const available = shouldShowChat(session, prompt === true, false)
  return { active:available && !manual, loading, available, select }
}

interface Snapshot {
  readonly thread: string
  readonly messages: readonly ChatMessage[] | null
  readonly step?: number
}

/** Re-read when a turn changes. Poll only during active work, then retry late writes briefly. */
export function useChatLog(session: LiveSession, step?: number) {
  const { id, claudeId:thread, state, changedAt } = session
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [version, setVersion] = useState(0)
  const tab = chatTab(session)
  const lastStep = useRef(step)
  const previousState = useRef(state)
  useEffect(() => {
    if (lastStep.current === step || state !== 'working') return
    lastStep.current = step
    // Let bursts of host steps settle before reading the updated transcript.
    const timer = window.setTimeout(()=>setVersion(n=>n+1),450)
    return ()=>window.clearTimeout(timer)
  },[step,state])
  useEffect(() => {
    let live = true
    let timer: number | undefined
    let attempts = 0
    // An in-flight read can still contain a partial answer as the host becomes ready.
    const settling = previousState.current === 'working' && canReply(session)
    previousState.current = state
    const read = async (): Promise<void> => {
      const observed = lastStep.current
      const messages = await window.api.chatHistory(id).catch(() => null)
      if (!live) return
      if (messages && tab.pending && mergePending(messages, tab.pending) === messages) tab.pending = undefined
      const last = messages?.at(-1)
      const waiting = (settling && attempts===0) || messages === null || tab.pending ||
        (state === 'needs-you' && (last?.role === 'user' || !last?.text))
      if (state === 'working' || (waiting && attempts++ < 3)) {
        timer = window.setTimeout(() => void read(), state === 'working' ? 4000 : 400 * attempts)
      }
      setSnapshot(previous => {
        if (previous?.thread === thread && previous.messages?.length && !messages?.length && (state === 'working' || attempts <= 3)) return previous
        return {thread, messages, step:observed}
      })
    }
    // The parent reports its selected tab in the same effect cycle.
    timer = window.setTimeout(() => void read(), 0)
    return () => { live = false; window.clearTimeout(timer) }
  }, [id, thread, state, changedAt, tab, version])
  const saved = snapshot?.thread === thread ? snapshot.messages : undefined
  const messages = mergePending(saved ?? [], tab.pending)
  return {
    messages, loading:saved === undefined && !messages.length, unavailable:saved === null,
    newActivity:step !== undefined && step !== snapshot?.step,
    submitted(text: string) {
      tab.pending = {after:saved?.at(-1)?.id, message:{id:'pending',role:'user',text}}
      setVersion(n=>n+1)
    }
  }
}
