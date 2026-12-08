import { useId, useRef } from 'react'
import { Link, NavLink } from 'react-router'

import { useLoginAs, useMe, useSignOut } from '../api/auth'
import { useScreens } from '../app/screens'
import { useUi } from '../app/ui'
import { PERSONAS, PERSONAS_ENABLED, personaFor, type Persona } from '../auth/personas'
import { cx } from '../lib/cx'

const ITEM =
  'flex w-full items-baseline justify-between gap-6 rounded-control px-3 py-2 text-left text-base text-ink hover:bg-limewash disabled:opacity-60'

export function PersonaMenu({ className }: { className?: string }) {
  const me = useMe()
  const screens = useScreens()
  const loginAs = useLoginAs()
  const signOut = useSignOut()
  const popoverId = useId()
  const popover = useRef<HTMLDivElement>(null)
  const close = () => popover.current?.hidePopover()
  const setPalette = useUi((ui) => ui.setPalette)

  const nickname = me.data?.nickname
  const persona = personaFor(nickname)
  const who = me.isPending ? 'Checking' : (persona?.label ?? nickname ?? 'Not signed in')
  const busy = loginAs.isPending || signOut.isPending
  const error = loginAs.error ?? signOut.error

  const become = (choice: Persona) =>
    loginAs.mutate({ nickname: choice.nickname, admin: choice.admin }, { onSuccess: close })

  return (
    <div className={className}>
      <button
        type="button"
        popoverTarget={popoverId}
        className="flex items-center gap-2 rounded-control px-2 py-1 text-sm whitespace-nowrap text-ink-2 hover:text-ink"
      >
        You: <span className="text-ink">{who}</span>
        <svg aria-hidden="true" viewBox="0 0 12 12" className="size-3 text-ink-2">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>

      <div
        id={popoverId}
        ref={popover}
        popover="auto"
        aria-label="Who you are"
        className="top-14 right-4 bottom-auto left-auto m-0 w-72 rounded-sheet border border-rule bg-paper p-2 text-ink shadow-float"
      >
        <nav aria-label="Screens" className="mb-2 border-b border-rule pb-2 md:hidden">
          <ul>
            {screens.map((screen) => (
              <li key={screen.to}>
                <NavLink
                  to={screen.to}
                  end={screen.end}
                  onClick={close}
                  className={({ isActive }) => cx(ITEM, isActive && 'font-semibold text-harbor')}
                >
                  {screen.label}
                </NavLink>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => {
                  close()
                  setPalette(true)
                }}
                className={ITEM}
              >
                Commands
              </button>
            </li>
          </ul>
        </nav>

        {PERSONAS_ENABLED && (
          <section aria-labelledby={`${popoverId}-personas`}>
            <h2 id={`${popoverId}-personas`} className="px-3 pt-2 pb-1 text-sm text-ink-2">
              Act as
            </h2>
            <ul>
              {PERSONAS.map((choice) => {
                const active = persona?.id === choice.id
                return (
                  <li key={choice.id}>
                    <button
                      type="button"
                      aria-pressed={active}
                      disabled={busy}
                      onClick={() => become(choice)}
                      className={cx(ITEM, active && 'text-harbor')}
                    >
                      <span className={cx(active && 'font-semibold')}>{choice.label}</span>
                      <span className="text-sm text-ink-2">{choice.nickname}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        <div className={cx(PERSONAS_ENABLED && 'mt-2 border-t border-rule pt-2')}>
          {me.data ? (
            <>
              <p className="px-3 py-1 text-sm text-ink-2">
                Signed in as <span className="text-ink">{me.data.nickname}</span>
                {me.data.is_admin && ', admin'}
              </p>
              <Link to="/org" onClick={close} className={ITEM}>
                Your organization
                {me.data.orgs.length > 0 && (
                  <span className="text-sm text-ink-2">
                    {me.data.orgs.some((org) => org.verified) ? 'Verified' : `${me.data.orgs.length} registered`}
                  </span>
                )}
              </Link>
              {me.data.is_admin && (
                <Link to="/review" onClick={close} className={ITEM}>
                  Review organizations and reports
                </Link>
              )}
              <button type="button" disabled={busy} onClick={() => signOut.mutate(undefined, { onSuccess: close })} className={ITEM}>
                Sign out
              </button>
            </>
          ) : (
            <Link to="/signin" onClick={close} className={ITEM}>
              Sign in with Google or email
            </Link>
          )}
        </div>

        {error && (
          <p role="alert" className="px-3 py-2 text-sm text-ink">
            {error.message}
          </p>
        )}
      </div>
    </div>
  )
}
