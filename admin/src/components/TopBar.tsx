import { Link, matchPath, NavLink, useLocation } from 'react-router'

import { MAP_SHEETS, useScreens } from '../app/screens'
import { useUi } from '../app/ui'
import { cx } from '../lib/cx'
import { PersonaMenu } from './PersonaMenu'
import { Wordmark } from './Wordmark'

const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K'

export function TopBar() {
  const setPalette = useUi((ui) => ui.setPalette)
  const screens = useScreens()
  const { pathname } = useLocation()
  const onMap = MAP_SHEETS.some((pattern) => matchPath(pattern, pathname) !== null)
  return (
    <header className="flex h-14 shrink-0 items-center gap-8 border-b border-rule bg-paper px-4 md:px-6">
      <Link to="/" className="rounded-control">
        <Wordmark />
        <span className="sr-only">, admin console map</span>
      </Link>

      <nav aria-label="Screens" className="hidden h-full md:block">
        <ul className="flex h-full items-stretch gap-6">
          {screens.map((screen) => (
            <li key={screen.to} className="flex">
              <NavLink
                to={screen.to}
                end={screen.end}
                className={({ isActive }) =>
                  cx(
                    'relative flex items-center text-base',
                    isActive || (screen.to === '/' && onMap)
                      ? 'text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-harbor'
                      : 'text-ink-2 hover:text-ink',
                  )
                }
              >
                {screen.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div className="ml-auto flex items-center gap-3">
        <PersonaMenu />
        <button
          type="button"
          onClick={() => setPalette(true)}
          aria-keyshortcuts="Meta+K Control+K"
          className="hidden rounded-control border border-rule px-2 py-1 text-sm text-ink-2 hover:text-ink md:block"
        >
          <span className="sr-only">Commands</span>
          <span aria-hidden="true">{SHORTCUT}</span>
        </button>
      </div>
    </header>
  )
}
