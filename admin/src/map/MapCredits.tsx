import { useState } from 'react'

const WIDE = '(min-width: 48rem)'
const LINK = 'text-ink-2 underline-offset-2 hover:text-ink hover:underline'

export function MapCredits() {
  const [open, setOpen] = useState(() => window.matchMedia(WIDE).matches)
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="absolute top-2 right-2 z-10 flex max-w-[calc(100%-1rem)] items-center"
    >
      <summary className="ml-auto flex size-6 cursor-pointer list-none items-center justify-center rounded-chip bg-paper/90 text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        <span className="sr-only">Map credits</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4">
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 7v4.5M8 4.6v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </summary>
      <p className="absolute top-0 right-7 rounded-control bg-paper/90 px-2 py-0.5 text-xs whitespace-nowrap text-ink-2">
        <a className={LINK} href="https://openfreemap.org" target="_blank" rel="noreferrer">
          OpenFreeMap
        </a>{' '}
        <a className={LINK} href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">
          © OpenMapTiles
        </a>{' '}
        Data from{' '}
        <a className={LINK} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap
        </a>
      </p>
    </details>
  )
}
