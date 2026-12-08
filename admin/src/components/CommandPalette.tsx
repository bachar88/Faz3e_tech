import { useQueryClient } from '@tanstack/react-query'
import { Command } from 'cmdk'
import { type ReactNode, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'

import { useLoginAs, useMe } from '../api/auth'
import { useMeta } from '../api/requests'
import { isProdApi, SIM_DEFAULTS, SIM_STATUS, type SimStatus, useSeed, useStartSim, useStopSim } from '../api/dev'
import { useScreens } from '../app/screens'
import { PALETTE_ID, useUi } from '../app/ui'
import { type Persona, PERSONAS, PERSONAS_ENABLED } from '../auth/personas'
import { formatCount, formatDuration } from '../lib/format'

type Destination = { path: string; label: string }

const SHEETS: Destination[] = [
  { path: '/list', label: 'Pins in view' },
  { path: '/post', label: 'Post request' },
  { path: '/helper', label: 'Helper panel' },
  { path: '/assistant', label: 'Assistant' },
  { path: '/org', label: 'Your organization' },
]

const POSTERS = PERSONAS.filter((persona) => !persona.admin)

const SEED = { helpers: 5000, requests: 300, replace: true }

function failure(error: unknown): string {
  if (isProdApi(error)) return 'This runs only against a dev API.'
  return error instanceof Error ? error.message : 'Something went wrong.'
}

function report<T>(work: Promise<T>, done: (result: T) => string): void {
  work.then(
    (result) => toast(done(result)),
    (error: unknown) => toast(failure(error)),
  )
}

function Item({ value, hint, onSelect }: { value: string; hint?: ReactNode; onSelect: () => void }) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className="flex cursor-pointer items-baseline justify-between gap-4 rounded-control px-3 py-2 text-base text-ink data-[selected=true]:bg-limewash data-[selected=true]:shadow-[inset_2px_0_0_var(--color-harbor)]"
    >
      {value}
      {hint && <span className="text-sm text-ink-2">{hint}</span>}
    </Command.Item>
  )
}

const GROUP =
  '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-sm [&_[cmdk-group-heading]]:text-ink-2'

export default function CommandPalette() {
  const dialog = useRef<HTMLDialogElement>(null)
  const setPalette = useUi((ui) => ui.setPalette)
  const hud = useUi((ui) => ui.hud)
  const toggleHud = useUi((ui) => ui.toggleHud)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useMe()
  const loginAs = useLoginAs()
  const startSim = useStartSim()
  const stopSim = useStopSim()
  const seed = useSeed()

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (!element.open) element.showModal()
    element.querySelector('input')?.focus()
  }, [])

  const run = (action: () => void) => () => {
    dialog.current?.close()
    action()
  }

  const becomeThen = (persona: Persona, then?: () => void) => {
    report(loginAs.mutateAsync({ nickname: persona.nickname, admin: persona.admin }), () => {
      then?.()
      return `You are now ${persona.label}, ${persona.nickname}.`
    })
  }

  const devTools = useMeta().data?.dev_tools ?? false
  const screens = useScreens()
    .map((screen): Destination => ({ path: screen.to, label: screen.label }))
    .concat(SHEETS)
    .concat(me.data?.is_admin ? [{ path: '/review', label: 'Review' }] : [])
    .concat(me.data === null ? [{ path: '/signin', label: 'Sign in' }] : [])

  return (
    <dialog
      ref={dialog}
      id={PALETTE_ID}
      aria-label="Command palette"
      onClose={() => setPalette(false)}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close()
      }}
      className="mx-auto mt-[12vh] mb-auto w-[min(36rem,calc(100vw-2rem))] rounded-sheet border border-rule bg-paper p-0 text-ink shadow-float backdrop:bg-ink/20"
    >
      <Command label="Commands" loop>
        <Command.Input
          placeholder="Go to a screen or run a command"
          className="w-full rounded-t-sheet border-b border-rule bg-paper px-4 py-3 text-base text-ink placeholder:text-ink-2 focus-visible:outline-offset-[-2px]"
        />
        <Command.List className={`max-h-[60vh] overflow-y-auto p-2 ${GROUP}`}>
          <Command.Empty className="px-3 py-6 text-base text-ink-2">No command matches that.</Command.Empty>

          <Command.Group heading="Go to">
            {screens.map((screen) => (
              <Item key={screen.path} value={screen.label} onSelect={run(() => void navigate(screen.path))} />
            ))}
          </Command.Group>

          {PERSONAS_ENABLED && (
            <Command.Group heading="Act as">
              {POSTERS.map((persona) => (
                <Item
                  key={`post-${persona.id}`}
                  value={`Post as ${persona.label}`}
                  hint={persona.nickname}
                  onSelect={run(() => becomeThen(persona, () => void navigate('/post')))}
                />
              ))}
              {PERSONAS.map((persona) => (
                <Item
                  key={`act-${persona.id}`}
                  value={`Act as ${persona.label}`}
                  hint={persona.nickname}
                  onSelect={run(() => becomeThen(persona))}
                />
              ))}
            </Command.Group>
          )}

          {devTools && (
            <Command.Group heading="Simulation">
              <Item
                value="Start simulation"
                hint="With its last settings"
                onSelect={run(() => {
                  const settings = queryClient.getQueryData<SimStatus>(SIM_STATUS)?.settings ?? SIM_DEFAULTS
                  report(
                    startSim.mutateAsync(settings),
                    () => `Simulation started: ${formatCount(settings.posts_per_min)} posts a minute.`,
                  )
                })}
              />
              <Item
                value="Stop simulation"
                onSelect={run(() => report(stopSim.mutateAsync(), () => 'Simulation stopped.'))}
              />
              <Item
                value="Seed the city"
                hint={`${formatCount(SEED.helpers)} helpers, ${formatCount(SEED.requests)} requests`}
                onSelect={run(() =>
                  report(
                    seed.mutateAsync(SEED),
                    (result) =>
                      `Seeded ${formatCount(result.helpers)} helpers and ${formatCount(result.requests)} requests in ${formatDuration(result.took_ms)}.`,
                  ),
                )}
              />
            </Command.Group>
          )}

          <Command.Group heading="Checks">
            {devTools && (
              <Item value="Run privacy check" onSelect={run(() => void navigate('/privacy?run=1'))} />
            )}
            <Item
              value={hud ? 'Hide performance HUD' : 'Show performance HUD'}
              hint={<kbd className="font-sans">`</kbd>}
              onSelect={run(toggleHud)}
            />
          </Command.Group>
        </Command.List>
      </Command>
    </dialog>
  )
}
