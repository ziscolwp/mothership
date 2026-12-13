import { useEffect, useRef, useState } from 'react'
import { imageName, listenForImage } from './imageBridge'
import type { Selection } from './imageBridge'
import type { Result } from '../shared/types'
import './image-viewer.css'

/** Mount once per session, including when the side panel is hidden. */
export function ImageViewer({ id }: { readonly id: string }): React.JSX.Element | null {
  const [selection, setSelection] = useState<Selection | null>(null)
  useEffect(() => listenForImage(id, setSelection), [id])
  if (!selection) return null
  return <Viewer id={id} initial={selection} onClose={() => setSelection(null)} />
}

interface Props {
  readonly id: string
  readonly initial: Selection
  readonly onClose: () => void
}

function Viewer({ id, initial, onClose }: Props): React.JSX.Element {
  const { paths } = initial
  const [index, setIndex] = useState(initial.index)
  const path = paths[index]!
  const dialog = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const [result, setResult] = useState<Result<string>>()
  const [warning, setWarning] = useState<string>()
  const [version, setVersion] = useState(0)
  const [scale, setScale] = useState(1)
  const [aspect, setAspect] = useState<number>()
  const [height, setHeight] = useState(0)
  const [width, setWidth] = useState(0)
  const next = (delta: number): void => {
    if (paths.length < 2) return
    // Two exports can contain identical pixels. Clear the previous element before
    // requesting the next file so the browser always measures the new frame.
    setResult(undefined)
    setAspect(undefined)
    setWarning(undefined)
    setScale(1)
    drag.current = null
    setIndex((n) => (n + delta + paths.length) % paths.length)
  }
  const zoom = (factor: number): void => setScale((n) => Math.max(1, Math.min(8, n * factor)))
  const quickLook = async (): Promise<void> => {
    const response = await window.api.preview(id, path).catch(() => null)
    if (!response?.ok) setWarning(response?.error ?? 'Quick Look is unavailable.')
  }

  useEffect(() => {
    dialog.current?.showModal()
    const element = stage.current!
    const observer = new ResizeObserver(() => {
      setHeight(element.clientHeight)
      setWidth(element.clientWidth)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let live = true
    void window.api.thumb(id, path, true).then(
      (data) => live && setResult(data),
      () => live && setResult({ ok: false, error: 'The image could not be loaded.' })
    )
    return () => { live = false }
  }, [id, path, version])
  useEffect(() => {
    const el = stage.current
    if (el) el.scrollTo((el.scrollWidth - el.clientWidth) / 2, (el.scrollHeight - el.clientHeight) / 2)
  }, [scale, aspect, width, height])

  return (
    <dialog ref={dialog} className="image-viewer" aria-label="Image preview" onClose={onClose}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return
        switch (event.key) {
          case 'ArrowLeft': next(-1); break
          case 'ArrowRight': next(1); break
          case '=':
          case '+': zoom(1.5); break
          case '-': zoom(1 / 1.5); break
          case '0': setScale(1); break
          default: return
        }
        event.preventDefault()
      }}>
      <header>
        <strong title={path} aria-live="polite">{imageName(path)}</strong>
        <button onClick={() => void quickLook()} title="Open the original in macOS Quick Look">Quick Look</button>
        <button onClick={() => dialog.current?.close()} aria-label="Close preview" title="Close preview (Esc)">Done</button>
      </header>
      <div className="image-stage" ref={stage}
        onPointerDown={(event) => {
          if (scale === 1 || event.button !== 0) return
          const el = event.currentTarget
          el.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX + el.scrollLeft, y: event.clientY + el.scrollTop }
        }}
        onPointerMove={(event) => {
          if (drag.current) event.currentTarget.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY)
        }}
        onLostPointerCapture={() => { drag.current = null }}
        onDoubleClick={() => setScale(scale === 1 ? 2 : 1)}
        data-zoom={scale > 1}
      >
        {result === undefined ? <span className="muted">Opening image…</span> : result.ok ? (
          <img key={path} src={result.value} alt={imageName(path)} draggable={false}
            style={{ width: aspect ? Math.min(width, height * aspect) * scale : 0 }}
            onLoad={(event) => setAspect(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight)}
            onError={() => setResult({ ok: false, error: 'The image could not be displayed. Try Quick Look.' })} />
        ) : (
          <div className="image-issue" role="alert">
            <p>{result.error}</p>
            <button onClick={() => { setResult(undefined); setWarning(undefined); setVersion((v) => v + 1) }}>Try again</button>
          </div>
        )}
      </div>
      {warning && <span className="image-warning" role="alert">{warning}</span>}
      <footer>
        {paths.length > 1 && (
          <div className="image-controls">
            <button onClick={() => next(-1)} aria-label="Previous image" title="Previous image (←)">‹</button>
            <span>{index + 1} of {paths.length}</span>
            <button onClick={() => next(1)} aria-label="Next image" title="Next image (→)">›</button>
          </div>
        )}
        <div className="image-controls">
          <button disabled={!aspect || scale === 1} onClick={() => zoom(1 / 1.5)} aria-label="Zoom out" title="Zoom out (−)">−</button>
          <button disabled={!aspect} onClick={() => setScale(1)} title="Fit to window (0)" aria-label="Fit to window">{scale === 1 ? 'Fit' : `${Math.round(scale * 100)}%`}</button>
          <button disabled={!aspect || scale >= 8} onClick={() => zoom(1.5)} aria-label="Zoom in" title="Zoom in (+)">+</button>
        </div>
      </footer>
    </dialog>
  )
}
