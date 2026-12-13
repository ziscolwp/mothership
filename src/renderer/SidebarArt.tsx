import { initials } from './sidebarModel'

const paths = {
  add: 'M9 3v12M3 9h12',
  close: 'm5 5 8 8m0-8-8 8',
  search: 'M12.8 7.6a5.2 5.2 0 1 1-10.4 0 5.2 5.2 0 0 1 10.4 0Zm-1.5 3.7 4.2 4.2',
  chevron: 'm7 4.5 4.5 4.5L7 13.5',
  accounts: 'M10 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM1.7 15c.3-2.9 2.4-4 5.3-4s5 1.1 5.3 4M12.7 3.7a2.7 2.7 0 0 1 0 5M14 11a4 4 0 0 1 2.5 3.5',
  swap: 'm5.8 6 3.2-3 3.2 3m-6.4 6L9 15l3.2-3',
  folders: 'M2 5V4a1.5 1.5 0 0 1 1.5-1.5h3L9 5h5.5A1.5 1.5 0 0 1 16 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 2 13.5V5Zm4.5 5.5 1.8 1.8 3.4-3.6',
  history: 'M2.5 8a6.5 6.5 0 1 1 1 4.6M2.4 4.4v3.9h3.8M9 5.6v3.7l2.3 1.6',
  settings: 'M2 5h2.5m4 0H16M2 13h8m4 0h2M8.5 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm5.5 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  star: 'M9 1.8 11.3 6.4 16.4 7.2 12.7 10.8 13.6 16 9 13.5 4.4 16 5.3 10.8 1.6 7.2 6.7 6.4Z',
  video: 'M2 4.5h14v10H2zM2 7.6h14M5 4.5l2 3.1M10 4.5l2 3.1',
  folder: 'M2 5V4a1.5 1.5 0 0 1 1.5-1.5h3L9 5h5.5A1.5 1.5 0 0 1 16 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 2 13.5V5Z'
}

export function Icon({ name, size = 16 }: { readonly name: keyof typeof paths; readonly size?: number }): React.JSX.Element {
  return <svg className={'nav-icon icon-' + name} width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <path d={paths[name]} stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

/** A cropped orbital track on the one action that launches a session. */
export function Orbit(): React.JSX.Element {
  return <svg className="launch-orbit" aria-hidden="true" viewBox="0 0 142 40" width="142" height="40" fill="none">
    <g transform="rotate(-26 75 20)" stroke="currentColor">
      <ellipse cx="75" cy="20" rx="72" ry="17" opacity=".26" />
      <ellipse cx="75" cy="20" rx="59" ry="13" opacity=".4" />
      <circle cx="41" cy="9.5" r="2.4" fill="currentColor" stroke="none" />
    </g>
    <path fill="currentColor" d="M82 9q.7 6.8 7 7-6.3.6-7 7-.5-6.4-7-7 6.5-.2 7-7ZM58 28q.4 4 4 4-3.6.4-4 4-.4-3.6-4-4 3.6 0 4-4Z"/>
    <circle cx="26" cy="9" r="1.3" fill="currentColor"/>
  </svg>
}

// Stable for the same name across sessions, filtering, pinning and reordering.
const colors = ['blue', 'jade', 'apricot', 'iris', 'rose', 'sky', 'gold'] as const
export function ClientMark({ name }: { readonly name: string }): React.JSX.Element {
  const hash = [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % colors.length, 0)
  return <span aria-hidden="true" className={'client-mark mark-' + colors[hash]}>{initials(name)}</span>
}
