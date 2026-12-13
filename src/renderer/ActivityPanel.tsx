// Beside a session's terminal: what the assistant is doing, step by step, with the pictures it looks at.
// The terminal only shows a tool call once it is done; this list shows each one as it starts.

import { useEffect, useRef, useState } from 'react'
import { toneOf, TONE_LABEL } from '../shared/order'
import type { LiveSession, Step } from '../shared/types'
import { clock } from './time'
import { galleryPaths } from '../shared/pictureLinks'
import { ImageGallery, ImageTile } from './ImageGallery'

/** How many steps the list keeps on screen (its latest). */
const SHOWN = 400

/** A session's steps as they happen; null for a session started before the app recorded them, undefined while loading. */
export function useSteps(id: string): Step[] | null | undefined {
  const [steps, setSteps] = useState<Step[] | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    setSteps(undefined)
    // Steps that arrive while the list is being fetched wait, and join it by their numbers.
    let early: Step[] | null = []
    const off = window.api.onStep((from, step) => {
      if (from !== id) return
      if (early) {
        early.push(step)
        if (early.length > SHOWN) early.shift()
      } else {
        setSteps((list) => list && step.n > (list.at(-1)?.n ?? 0) ? [...list, step].slice(-SHOWN) : list)
      }
    })
    void window.api.steps(id).catch(() => [] as Step[]).then((list) => {
      if (!live || !early) return
      const last = list?.at(-1)?.n ?? 0
      setSteps(list ? [...list, ...early.filter((s) => s.n > last)].slice(-SHOWN) : list)
      early = null
    })
    return () => {
      live = false
      off()
    }
  }, [id])
  return steps
}

interface Props {
  readonly session: LiveSession
  readonly steps: readonly Step[]
  readonly mode?: 'activity' | 'images'
}

export function ActivityPanel({ session, steps, mode = 'activity' }: Props): React.JSX.Element {
  if (mode === 'images') return <ImageGallery session={session} steps={steps} />
  return <Timeline session={session} steps={steps} />
}

function Timeline({ session, steps }: Props): React.JSX.Element {
  const images = galleryPaths(session.cwd, steps, []).session
  const list = useRef<HTMLDivElement>(null)
  /** Follows the newest step unless you scrolled up to read. */
  const follow = useRef(true)
  useEffect(() => {
    const el = list.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [steps.at(-1)?.n])
  const tone = toneOf(session)
  const now = session.state === 'working' ? (session.activity ?? (session.wait === 'background' ? session.reason : null) ?? 'Thinking…') : TONE_LABEL[tone]

  return (
    <aside className="activity" aria-label="Activity">
      <header className="activity-head">
        <h2>Activity</h2>
        <p className={`activity-now is-${tone}`} title={now}>
          {now}
        </p>
      </header>
      <div
        className="activity-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {steps.length === 0 && <p className="activity-empty">Steps appear here as work begins. Open Images to browse this folder.</p>}
        {steps.map((step) => (
          <div key={step.n} className={`step${step.agent ? ' is-agent' : ''}`}>
            <time className="step-time">{clock(step.at).replace(/\s?[ap]\.?m\.?$/i, '')}</time>
            <span className="step-label">
              {step.agent && <span className="step-agent">{step.agent}</span>}
              {step.label}
            </span>
            {step.image && <ImageTile compact id={session.id} path={step.image} paths={images} />}
          </div>
        ))}
      </div>
    </aside>
  )
}
