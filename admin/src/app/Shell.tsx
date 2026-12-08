import { lazy, Suspense, useEffect } from 'react'
import { Outlet } from 'react-router'

import { TopBar } from '../components/TopBar'
import { LiveUpdates } from '../realtime/LiveUpdates'
import { PALETTE_ID, useUi } from './ui'

const Hud = lazy(() => import('../hud/Hud'))
const CommandPalette = lazy(() => import('../components/CommandPalette'))

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
}

function closePalette(): void {
  const dialog = document.getElementById(PALETTE_ID)
  if (dialog instanceof HTMLDialogElement && dialog.open) dialog.close()
  else useUi.getState().setPalette(false)
}

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const ui = useUi.getState()
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (!ui.palette) ui.setPalette(true)
        else closePalette()
      } else if (
        (event.key === '`' || event.code === 'Backquote') &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isTyping(event.target)
      ) {
        event.preventDefault()
        ui.toggleHud()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

export function Shell() {
  useShortcuts()
  const hud = useUi((ui) => ui.hud)
  const palette = useUi((ui) => ui.palette)
  return (
    <div className="flex h-dvh flex-col">
      <a
        href="#main"
        className="sr-only-focusable absolute top-2 left-2 z-50 rounded-control bg-ink px-4 py-2 text-sm text-paper"
      >
        Skip to content
      </a>
      <TopBar />
      <main id="main" className="relative flex min-h-0 flex-1 flex-col">
        <Outlet />
      </main>
      <LiveUpdates />
      <Suspense fallback={null}>
        {hud && <Hud />}
        {palette && <CommandPalette />}
      </Suspense>
    </div>
  )
}
