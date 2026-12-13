import { useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { providerName } from '../shared/profiles'
import type { Profile } from '../shared/profiles'
import './sign-in.css'

interface Props {
  readonly profile: Profile
  readonly onDone: (success: boolean) => void
}

type Status = { readonly state: 'pending' | 'complete' } | { readonly state: 'failed'; readonly message: string }

export function SignIn(props: Props): React.JSX.Element {
  return <AccountLogin key={props.profile.id} {...props} />
}

function AccountLogin({ profile, onDone }: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<Status>({ state: 'pending' })
  const pending = status.state === 'pending'
  const name = providerName(profile.provider)

  useEffect(() => {
    const element = host.current
    if (!pending || !element) return
    let disposed = false
    let release: (() => void) | undefined

    // React StrictMode immediately cleans up its first mount. Defer the native login so one
    // click only ever starts one browser flow. No output is kept in React state or history.
    const launch = window.setTimeout(() => {
      const ticket = crypto.randomUUID()
      const open = (_event: MouseEvent, url: string): void => window.api.openLink(url)
      const terminal = new Terminal({
        theme: { background: '#19191b', foreground: '#e9e8e6', cursor: '#e9e8e6', selectionBackground: '#3a4a6b' },
        fontFamily: '"SF Mono", Menlo, Monaco, monospace', fontSize: 13, lineHeight: 1.3,
        cursorBlink: true, scrollback: 120, linkHandler: { activate: open }
      })
      const fit = new FitAddon()
      terminal.loadAddon(fit)
      terminal.loadAddon(new WebLinksAddon(open))
      terminal.open(element)
      fit.fit()
      terminal.focus()
      terminal.attachCustomKeyEventHandler(event => !event.metaKey && event.key !== 'Tab' && event.key !== 'Escape')
      terminal.onData(data => window.api.inputSignIn(ticket, data))
      const offData = window.api.onSignInData((id, data) => {
        if (ticket === id && !disposed) terminal.write(data)
      })
      const offExit = window.api.onSignInExit((id, success) => {
        if (ticket !== id || disposed) return
        setStatus(success ? { state: 'complete' } : { state: 'failed', message: 'Sign-in ended before it finished. Check the account in your browser and try again.' })
      })
      const size = (): void => {
        if (disposed || !element.clientWidth) return
        fit.fit()
        window.api.resizeSignIn(ticket, terminal.cols, terminal.rows)
      }
      const observer = new ResizeObserver(size)
      observer.observe(element)
      release = () => {
        offData()
        offExit()
        observer.disconnect()
        window.api.cancelSignIn(ticket)
        terminal.dispose()
        element.replaceChildren()
      }
      void window.api.startSignIn(profile.id, ticket, terminal.cols, terminal.rows).then(result => {
        if (disposed) return
        if (result.ok) size()
        else setStatus({ state: 'failed', message: result.error })
      }).catch(() => {
        if (!disposed) setStatus({ state: 'failed', message: 'Could not start sign-in. Close this panel and try again.' })
      })
    }, 0)
    return () => {
      disposed = true
      window.clearTimeout(launch)
      release?.()
    }
  }, [profile.id, pending])

  const complete = status.state === 'complete'
  return (
    <section className="sign-in">
      <h2>{complete ? `Signed in to ${name}` : `Sign in to ${name}`}</h2>
      {pending && (
        <>
          <p>Confirm <strong>{profile.label}</strong> in your browser. If you get a code, paste it here and press Return.</p>
          <div className="sign-in-terminal" ref={host} role="group" aria-label={`${name} sign-in`} />
        </>
      )}
      {status.state === 'failed' && <p className="error" role="alert">{status.message}</p>}
      {complete && <p role="status">You can now choose <strong>{profile.label}</strong> when you start a session.</p>}
      <div className="dialog-actions">
        <span className="spacer" />
        {!complete && <button type="button" onClick={() => onDone(false)}>Cancel</button>}
        {status.state === 'failed' && <button type="button" className="primary" onClick={() => setStatus({ state: 'pending' })} autoFocus>Try again</button>}
        {complete && <button type="button" className="primary" onClick={() => onDone(true)} autoFocus>Continue</button>}
      </div>
    </section>
  )
}
