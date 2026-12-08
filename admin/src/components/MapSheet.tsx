import { type ReactNode, useEffect, useId, useLayoutEffect, useRef } from 'react'

import { cx } from '../lib/cx'
import { NO_INSET, useMapControls } from '../screens/mapControls'

const WIDE = '(min-width: 48rem)'

export function MapSheet({
  title,
  eyebrow,
  leading,
  onClose,
  children,
  className,
}: {
  title: ReactNode
  eyebrow?: ReactNode
  leading?: ReactNode
  onClose: () => void
  children: ReactNode
  className?: string
}) {
  const { setInset } = useMapControls()
  const sheet = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const headingId = useId()

  useLayoutEffect(() => {
    const element = sheet.current
    const area = element?.parentElement
    if (!element || !area) return
    const wide = window.matchMedia(WIDE)
    const measure = () => {
      const own = element.getBoundingClientRect()
      const map = area.getBoundingClientRect()
      setInset(
        wide.matches
          ? { left: Math.max(0, own.right - map.left), bottom: 0 }
          : { left: 0, bottom: Math.max(0, map.bottom - own.top) },
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(area)
    wide.addEventListener('change', measure)
    return () => {
      observer.disconnect()
      wide.removeEventListener('change', measure)
      setInset(NO_INSET)
    }
  }, [setInset])

  useEffect(() => heading.current?.focus({ preventScroll: true }), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const focused = document.activeElement
      if (focused === document.body || sheet.current?.contains(focused)) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <section
      ref={sheet}
      aria-labelledby={headingId}
      className={cx(
        'absolute inset-x-0 bottom-0 z-20 flex max-h-[60dvh] flex-col rounded-t-sheet bg-paper shadow-float',
        'md:inset-x-auto md:top-4 md:bottom-auto md:left-4 md:max-h-[calc(100%-2rem)] md:w-[400px] md:rounded-sheet',
        className,
      )}
    >
      <header className="flex shrink-0 items-start gap-3 border-b border-rule px-5 pt-4 pb-3">
        {leading}
        <div className="min-w-0 flex-1">
          {eyebrow && <p className="text-sm text-ink-2">{eyebrow}</p>}
          <h2 id={headingId} ref={heading} tabIndex={-1} className="text-lg font-semibold text-ink outline-none">
            {title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mt-1 -mr-2 grid size-9 shrink-0 place-items-center rounded-control text-ink-2 hover:bg-limewash hover:text-ink"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4">
            <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-4 pb-5">{children}</div>
    </section>
  )
}
