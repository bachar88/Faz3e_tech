import { useId } from 'react'

import type { Histogram } from '../api/admin'
import { formatCount } from '../lib/format'

const W = 320
const H = 96
const GAP = 2

function edge(value: number, unit: 'ms' | 's'): string {
  if (unit === 's') return value >= 60 ? `${value / 60} min` : `${value} s`
  return value >= 1000 ? `${value / 1000} s` : `${value} ms`
}

export function HistogramBars({ histogram, budget }: { histogram: Histogram; budget: number | null }) {
  const hatchId = useId()
  const bins = histogram.bins
  const most = Math.max(1, ...bins.map((bin) => bin.count))
  const barW = (W - GAP * (bins.length - 1)) / bins.length
  const unit = histogram.unit
  return (
    <figure className="m-0">
      <svg role="img" aria-hidden="true" viewBox={`0 0 ${W} ${H + 18}`} className="h-auto w-full">
        <defs>
          <pattern id={hatchId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="4" height="4" fill="var(--color-paper)" />
            <line x1="0" y1="0" x2="0" y2="4" stroke="var(--color-ink)" strokeWidth="2" />
          </pattern>
        </defs>
        <line x1="0" x2={W} y1={H + 0.5} y2={H + 0.5} stroke="var(--color-rule)" />
        {bins.map((bin, index) => {
          const height = bin.count === 0 ? 0 : Math.max(2, (bin.count / most) * (H - 4))
          const over = budget !== null && bin.lo >= budget
          return (
            <rect
              key={bin.lo}
              x={index * (barW + GAP)}
              y={H - height}
              width={barW}
              height={height}
              fill={over ? `url(#${hatchId})` : 'var(--color-ink)'}
              stroke={over ? 'var(--color-ink)' : 'none'}
              strokeWidth="1"
            />
          )
        })}
        <text x="0" y={H + 14} className="fill-ink-2 text-xs">
          {edge(bins[0]?.lo ?? 0, unit)}
        </text>
        <text x={W} y={H + 14} textAnchor="end" className="fill-ink-2 text-xs">
          {bins.length ? `${edge(bins[bins.length - 1].lo, unit)} and more` : ''}
        </text>
      </svg>
      <figcaption className="sr-only">
        <ul>
          {bins.map((bin) => (
            <li key={bin.lo}>
              {bin.hi === null ? `${edge(bin.lo, unit)} and more` : `${edge(bin.lo, unit)} to ${edge(bin.hi, unit)}`}:{' '}
              {formatCount(bin.count)}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  )
}
