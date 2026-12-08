import { useId } from 'react'

import { cx } from '../lib/cx'
import { formatDuration } from '../lib/format'
import { LIFECYCLE_STEPS } from '../lib/lifecycle'

export function LifecycleTrack({
  timings,
  className,
}: {
  timings: ReadonlyArray<number | null>
  className?: string
}) {
  return (
    <section
      aria-labelledby="lifecycle-title"
      className={cx('h-14 shrink-0 items-center gap-6 border-t border-rule bg-paper px-6', className)}
    >
      <h2 id="lifecycle-title" className="hidden shrink-0 text-sm text-ink-2 lg:block">
        Life of a request
      </h2>
      <ol className="flex min-w-0 flex-1 items-center">
        {LIFECYCLE_STEPS.map((label, index) => {
          const ms = timings[index] ?? null
          return (
            <li key={label} className={cx('flex items-center', index > 0 && 'flex-1')}>
              {index > 0 && <span aria-hidden="true" className="mx-3 h-px min-w-3 flex-1 bg-rule" />}
              <span
                aria-hidden="true"
                className={cx(
                  'grid size-5 shrink-0 place-items-center rounded-chip text-xs',
                  ms === null ? 'border border-ink-2 text-ink-2' : 'bg-ink text-paper',
                )}
              >
                {index + 1}
              </span>
              <span className="ml-2 text-sm whitespace-nowrap text-ink">{label}</span>
              {ms === null ? (
                <span className="sr-only">not yet</span>
              ) : (
                <span className="ml-2 text-sm whitespace-nowrap text-ink-2">{formatDuration(ms)}</span>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

export function LifecycleSteps({
  timings,
  className,
}: {
  timings: ReadonlyArray<number | null>
  className?: string
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className={className}>
      <h3 id={titleId} className="text-base font-semibold text-ink">
        Life of this request
      </h3>
      <ol className="mt-3">
        {LIFECYCLE_STEPS.map((label, index) => {
          const ms = timings[index] ?? null
          const last = index === LIFECYCLE_STEPS.length - 1
          return (
            <li key={label} className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-x-3">
              <span className="flex flex-col items-center">
                <span
                  aria-hidden="true"
                  className={cx(
                    'grid size-5 shrink-0 place-items-center rounded-chip text-xs',
                    ms === null ? 'border border-ink-2 text-ink-2' : 'bg-ink text-paper',
                  )}
                >
                  {index + 1}
                </span>
                {!last && <span aria-hidden="true" className="min-h-4 w-px flex-1 bg-rule" />}
              </span>
              <span className={cx('text-sm text-ink', !last && 'pb-4')}>{label}</span>
              {ms === null ? (
                <span className="sr-only">not yet</span>
              ) : (
                <span className="text-right text-sm text-ink-2 tabular-nums">{formatDuration(ms)}</span>
              )}
            </li>
          )
        })}
      </ol>
      {timings.every((ms) => ms === null) && (
        <p className="mt-1 text-xs text-ink-2">Timings are measured for admins.</p>
      )}
    </section>
  )
}
