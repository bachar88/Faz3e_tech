import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'

import { cx } from '../lib/cx'
import { formatCount, formatDuration, NO_DATA } from '../lib/format'

export type LedgerMeasure = {
  id: string
  label: string
  href?: string
  kind: 'count' | 'duration'
  value: number | null
  budget?: { ms: number; label: string }
  series?: number[]
}

export type LedgerStatus = { id: string; label: string; value: ReactNode }

type Row = LedgerMeasure | LedgerStatus

function isMeasure(row: Row): row is LedgerMeasure {
  return 'kind' in row
}

export function InvertedChip({ children }: { children: ReactNode }) {
  return <span className="rounded-chip bg-ink px-2 py-0.5 text-paper">{children}</span>
}

function MeasureValue({ row }: { row: LedgerMeasure }) {
  if (row.value === null) {
    return (
      <>
        <span aria-hidden="true">{NO_DATA}</span>
        <span className="sr-only">No data yet</span>
      </>
    )
  }
  const text = row.kind === 'count' ? formatCount(row.value) : formatDuration(row.value)
  return row.budget && row.value > row.budget.ms ? <InvertedChip>{text}</InvertedChip> : text
}

function LedgerRow({ row }: { row: Row }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 border-b border-rule px-5 py-3">
      <dt className="text-sm text-ink-2">
        {isMeasure(row) && row.href ? (
          <Link to={row.href} className="text-harbor underline underline-offset-2">
            {row.label}
          </Link>
        ) : (
          row.label
        )}
      </dt>
      <dd className="text-right text-lg text-ink">
        {isMeasure(row) ? <MeasureValue row={row} /> : row.value}
      </dd>
      {isMeasure(row) && row.budget && (
        <dd className="col-span-2 mt-2">
          <div className="flex items-center gap-3">
            <Sparkline values={row.series ?? []} className="h-5 min-w-0 flex-1" />
            <BudgetGauge value={row.value} budgetMs={row.budget.ms} label={row.budget.label} />
          </div>
          <p className="mt-1 text-right text-xs text-ink-2">{row.budget.label}</p>
        </dd>
      )}
    </div>
  )
}

export function LedgerRows({ rows }: { rows: Row[] }) {
  return (
    <dl>
      {rows.map((row) => (
        <LedgerRow key={row.id} row={row} />
      ))}
    </dl>
  )
}

const GAUGE_W = 96
const GAUGE_H = 14
const TRACK_Y = 5
const TRACK_H = 4
const GAUGE_SPAN = 1.5

export function BudgetGauge({
  value,
  budgetMs,
  label,
}: {
  value: number | null
  budgetMs: number
  label: string
}) {
  const hatchId = useId()
  const max = budgetMs * GAUGE_SPAN
  const tickX = GAUGE_W / GAUGE_SPAN
  const fillX = value === null ? 0 : Math.min(value / max, 1) * GAUGE_W
  const description =
    value === null ? `No data yet. ${label}.` : `${formatDuration(value)}. ${label}.`

  return (
    <svg
      role="img"
      aria-label={description}
      width={GAUGE_W}
      height={GAUGE_H}
      viewBox={`0 0 ${GAUGE_W} ${GAUGE_H}`}
      className="shrink-0"
    >
      <defs>
        <pattern id={hatchId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="4" height="4" fill="var(--color-paper)" />
          <line x1="0" y1="0" x2="0" y2="4" stroke="var(--color-ink)" strokeWidth="2" />
        </pattern>
      </defs>
      <rect x="0" y={TRACK_Y} width={GAUGE_W} height={TRACK_H} fill="var(--color-rule)" />
      {fillX > 0 && (
        <rect x="0" y={TRACK_Y} width={Math.min(fillX, tickX)} height={TRACK_H} fill="var(--color-ink)" />
      )}
      {fillX > tickX && (
        <rect
          x={tickX}
          y={TRACK_Y - 1}
          width={fillX - tickX}
          height={TRACK_H + 2}
          fill={`url(#${hatchId})`}
          stroke="var(--color-ink)"
          strokeWidth="1"
        />
      )}
      <line x1={tickX} x2={tickX} y1="1" y2={GAUGE_H - 1} stroke="var(--color-ink)" strokeWidth="1.5" />
    </svg>
  )
}

export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  const width = 100
  const height = 20
  if (values.length < 2) {
    return (
      <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={className}>
        <line
          x1="0"
          x2={width}
          y1={height - 1}
          y2={height - 1}
          stroke="var(--color-rule)"
          strokeWidth="1"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    )
  }
  const max = Math.max(...values) || 1
  const step = width / (values.length - 1)
  const points = values
    .map((v, i) => `${(i * step).toFixed(2)},${(height - 1 - (v / max) * (height - 2)).toFixed(2)}`)
    .join(' ')
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={className}>
      <polyline
        points={points}
        fill="none"
        stroke="var(--color-ink-2)"
        strokeWidth="1.25"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

const FOOTNOTE = 'Measured live from the API. A dash means no data yet.'

export function LedgerRail({ rows, className }: { rows: Row[]; className?: string }) {
  return (
    <aside
      aria-labelledby="ledger-title"
      className={cx('w-80 shrink-0 flex-col overflow-y-auto border-l border-rule bg-paper', className)}
    >
      <h2 id="ledger-title" className="px-5 pt-5 pb-2 text-base font-semibold text-ink">
        Ledger
      </h2>
      <LedgerRows rows={rows} />
      <p className="px-5 py-4 text-xs text-ink-2">{FOOTNOTE}</p>
    </aside>
  )
}

export function LedgerSheet({ rows, className }: { rows: Row[]; className?: string }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <div className={cx('absolute inset-x-3 bottom-3 z-10 rounded-sheet bg-paper shadow-float', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        className="flex w-full flex-col items-center rounded-sheet px-5 pt-2 pb-3"
      >
        <span aria-hidden="true" className="h-1 w-9 rounded-chip bg-rule" />
        <span className="mt-2 flex w-full items-center justify-between text-base">
          <span className="font-semibold text-ink">Ledger</span>
          <span className="text-sm text-ink-2">{open ? 'Hide' : 'Show'}</span>
        </span>
      </button>
      {open && (
        <div
          id={panelId}
          onClick={(event) => {
            if ((event.target as Element).closest('a')) setOpen(false)
          }}
          className="max-h-[50dvh] overflow-y-auto border-t border-rule"
        >
          <LedgerRows rows={rows} />
          <p className="px-5 py-4 text-xs text-ink-2">{FOOTNOTE}</p>
        </div>
      )}
    </div>
  )
}
