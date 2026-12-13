import { useEffect, useRef, useState } from 'react'
import { galleryPaths } from '../shared/pictureLinks'
import type { PictureFolder } from '../shared/pictureLinks'
import type { LiveSession, Result, Step } from '../shared/types'
import { imageName, openImage } from './imageBridge'
import './image-gallery.css'

interface TileProps {
  readonly id: string
  readonly path: string
  readonly paths: readonly string[]
  readonly compact?: boolean
}

/** Only ask for thumbnails near the viewport. Scrolling away releases the image too. */
export function ImageTile({ id, path, paths, compact }: TileProps): React.JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  const [result, setResult] = useState<Result<string>>()
  useEffect(() => {
    let request = 0
    const observer = new IntersectionObserver(([entry]) => {
      const token = ++request
      if (!entry?.isIntersecting) {
            return
      }
      void window.api.thumb(id, path).then(
        (data) => token === request && setResult(data),
        () => token === request && setResult({ ok: false, error: 'Could not load this image.' })
      )
    }, { rootMargin: '160px' })
    observer.observe(button.current!)
    return () => {
      request++
      observer.disconnect()
    }
  }, [id, path])
  const name = imageName(path)
  return (
    <button ref={button} className={compact ? 'step-picture' : 'image-tile'}
      onClick={() => openImage(id, path, paths)} aria-label={`Preview ${name}`}
      title={result && !result.ok ? result.error : path}>
      <span className="image-thumb">
        {result === undefined ? <span>Loading…</span> : result.ok
          ? <img alt="" src={result.value} onError={() => setResult({ ok: false, error: 'Could not display this thumbnail.' })} />
          : <span>Preview unavailable</span>}
      </span>
      {!compact && <span className="image-name">{name}</span>}
    </button>
  )
}

interface Props {
  readonly session: LiveSession
  readonly steps: readonly Step[]
}

export function ImageGallery({ session, steps }: Props): React.JSX.Element {
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<Result<PictureFolder>>()
  // Recheck when a turn finishes or the editor comes back from another app.
  // Keep the scroll position and visible thumbnails during background refreshes.
  const finishedAt = session.state === 'needs-you' ? session.changedAt : null
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const changed = () => setRefresh(n => n + 1)
    window.addEventListener('focus', changed)
    return () => window.removeEventListener('focus', changed)
  }, [])
  useEffect(() => {
    if (finishedAt === null) return
    const timer = window.setTimeout(() => setRefresh(n => n + 1), 350)
    return () => window.clearTimeout(timer)
  }, [finishedAt])
  useEffect(() => {
    // Let App report the selected tab before asking main to browse its folder.
    let live = true
    setResult(undefined)
    const frame = requestAnimationFrame(() => {
      void window.api.pictures(session.id).then(
        (data) => live && setResult(data),
        () => live && setResult({ ok: false, error: 'Could not read this folder. Try Refresh.' })
      )
    })
    return () => {
      live = false
      cancelAnimationFrame(frame)
    }
  }, [session.id, version, refresh])
  const groups = galleryPaths(session.cwd, steps, result?.ok ? result.value.paths : [])
  const paths = [...groups.session, ...groups.folder]
  const openedAt = new Map(steps.map((step) => [step.image, step.n]))
  const tiles = (images: string[]): React.JSX.Element => (
    <div className="image-grid">
      {images.map((path) => <ImageTile key={JSON.stringify([path, openedAt.get(path)])} id={session.id} path={path} paths={paths} />)}
    </div>
  )
  return (
    <aside className="activity image-gallery" aria-label="Images">
      <header className="activity-head">
        <h2>Images</h2>
        <button disabled={!result} onClick={() => { setResult(undefined); setVersion((n) => n + 1) }} title="Look for new and updated images">Refresh</button>
      </header>
      <div className="image-scroll" key={version}>
        {groups.session.length > 0 && (
          <>
            <h3>This session <span>{groups.session.length}</span></h3>
            {tiles(groups.session)}
          </>
        )}
        <h3 title={session.cwd}>In this folder {result?.ok && <span>{groups.folder.length}</span>}</h3>
        {!result && <p role="status">Looking for images…</p>}
        {result && !result.ok && <p role="alert">{result.error}</p>}
        {result?.ok && (groups.folder.length > 0 ? tiles(groups.folder) : (
          <p>{groups.session.length ? 'No other images found.' : 'No images found yet. Images opened in this session appear here. Choose Refresh to check again.'}</p>
        ))}
        {result?.ok && result.value.truncated && <p>Showing a selection of recent images. Open a session in a smaller folder to narrow the search.</p>}
      </div>
    </aside>
  )
}
