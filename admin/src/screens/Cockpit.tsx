import { useId, useState } from 'react'

import {
  type Histogram,
  type MetricsSnapshot,
  type Quantiles,
  type RouteMetrics,
  useHistograms,
  useLatency,
  useLiveMetrics,
  useTopQueries,
} from '../api/admin'
import { useMe } from '../api/auth'
import { HistogramBars } from '../components/HistogramBars'
import { BudgetGauge, InvertedChip } from '../components/Ledger'
import { LatencyChart } from '../components/LatencyChart'
import { AdminOnly, Page, PageSection } from '../components/Page'
import { BUDGETS, ROUTE_BUDGETS } from '../lib/budgets'
import { formatCount, formatDuration, NO_DATA } from '../lib/format'

const DEFAULT_ROUTE = 'GET /pins'
const TH = 'py-2 pr-4 text-left text-sm font-normal text-ink-2'
const TH_NUM = 'py-2 pl-4 text-right text-sm font-normal text-ink-2'
const TD = 'border-t border-rule py-2 pr-4 text-base text-ink'
const TD_NUM = 'border-t border-rule py-2 pl-4 text-right text-base text-ink tabular-nums'

function Ms({ value, budget }: { value: number | null | undefined; budget?: number }) {
  if (value === null || value === undefined) return <span aria-label="No data yet">{NO_DATA}</span>
  const text = formatDuration(value)
  return budget !== undefined && value > budget ? <InvertedChip>{text}</InvertedChip> : <>{text}</>
}

export default function Cockpit() {
  return (
    <Page title="Cockpit">
      <AdminOnly what="The Cockpit's measurements">
        <Instruments />
      </AdminOnly>
    </Page>
  )
}

function Instruments() {
  const admin = useMe().data?.is_admin ?? false
  const metrics = useLiveMetrics(admin)
  const snapshot = metrics.data
  const [route, setRoute] = useState(DEFAULT_ROUTE)

  return (
    <>
      <Now snapshot={snapshot} />
      <Latency snapshot={snapshot} route={route} onRoute={setRoute} />
      <Routes snapshot={snapshot} />
      <LifeOfARequest snapshot={snapshot} />
      <Database />
    </>
  )
}

function Now({ snapshot }: { snapshot: MetricsSnapshot | undefined }) {
  const items: [string, string][] = [
    ['Requests per second', snapshot ? snapshot.rps.toFixed(1) : NO_DATA],
    ['Pins live', snapshot ? formatCount(snapshot.pins_live) : NO_DATA],
    ['Live connections', snapshot ? formatCount(snapshot.ws_connections) : NO_DATA],
    ['Live events per second', snapshot ? snapshot.ws_events_per_s.toFixed(1) : NO_DATA],
    ['Database pool in use', snapshot ? `${snapshot.db_pool_in_use} of ${snapshot.db_pool_size}` : NO_DATA],
    ['Running for', snapshot ? formatDuration(snapshot.uptime_s * 1000) : NO_DATA],
  ]
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3 lg:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-sm text-ink-2">{label}</dt>
          <dd className="mt-1 text-lg text-ink tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Latency({
  snapshot,
  route,
  onRoute,
}: {
  snapshot: MetricsSnapshot | undefined
  route: string
  onRoute: (route: string) => void
}) {
  const admin = useMe().data?.is_admin ?? false
  const latency = useLatency(route, admin)
  const selectId = useId()
  const routes = [...new Set([DEFAULT_ROUTE, ...(snapshot?.routes.map((entry) => entry.route) ?? [])])].sort()
  const budget = ROUTE_BUDGETS[route] ?? null
  const calls = latency.data?.points.reduce((sum, point) => sum + point.count, 0) ?? 0

  return (
    <PageSection
      title="Latency over time"
      aside={
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-2">
          <label htmlFor={selectId} className="sr-only">
            Route
          </label>
          <select
            id={selectId}
            value={route}
            onChange={(event) => onRoute(event.target.value)}
            className="rounded-control border border-rule bg-paper px-2 py-1 text-sm text-ink"
          >
            {routes.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0.5 w-5 bg-ink-2" />
            p50
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0.5 w-5 bg-ink" />
            p95
          </span>
          {budget !== null && (
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="w-5 border-t border-dashed border-ink" />
              Budget {formatDuration(budget)}
            </span>
          )}
        </div>
      }
    >
      {latency.data ? (
        <>
          <LatencyChart series={latency.data} budgetMs={budget} />
          <p className="mt-2 text-sm text-ink-2">
            Last 5 minutes in 5 s steps, server time. {calls ? `${formatCount(calls)} calls.` : 'No calls yet.'}
          </p>
        </>
      ) : (
        <p className="text-base text-ink-2">Reading the last 5 minutes</p>
      )}
    </PageSection>
  )
}

function Routes({ snapshot }: { snapshot: MetricsSnapshot | undefined }) {
  const routes = [...(snapshot?.routes ?? [])].sort((a, b) => b.count - a.count)
  return (
    <PageSection title="Routes" aside={<p className="text-sm text-ink-2">Server time over each route's last 5,000 calls</p>}>
      {routes.length === 0 ? (
        <p className="text-base text-ink-2">No calls yet. Use the map or start the simulator.</p>
      ) : (
        <div role="region" aria-label="Routes, scrolls sideways" tabIndex={0} className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Route
                </th>
                <th scope="col" className={TH_NUM}>
                  Calls
                </th>
                <th scope="col" className={TH_NUM}>
                  p50
                </th>
                <th scope="col" className={TH_NUM}>
                  p95
                </th>
                <th scope="col" className={TH_NUM}>
                  p99
                </th>
                <th scope="col" className={TH_NUM}>
                  Errors
                </th>
                <th scope="col" className={`${TH_NUM} pr-0`}>
                  Budget
                </th>
              </tr>
            </thead>
            <tbody>
              {routes.map((entry) => (
                <RouteRow key={entry.route} entry={entry} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageSection>
  )
}

function RouteRow({ entry }: { entry: RouteMetrics }) {
  const budget = ROUTE_BUDGETS[entry.route]
  return (
    <tr>
      <th scope="row" className={`${TD} text-left font-normal`}>
        {entry.route}
      </th>
      <td className={TD_NUM}>{formatCount(entry.count)}</td>
      <td className={TD_NUM}>
        <Ms value={entry.p50_ms} />
      </td>
      <td className={TD_NUM}>
        <Ms value={entry.p95_ms} budget={budget} />
      </td>
      <td className={TD_NUM}>
        <Ms value={entry.p99_ms} />
      </td>
      <td className={TD_NUM}>{entry.errors ? <InvertedChip>{formatCount(entry.errors)}</InvertedChip> : '0'}</td>
      <td className={`${TD_NUM} pr-0`}>
        {budget === undefined ? (
          <span className="text-sm text-ink-2">None set</span>
        ) : (
          <span className="inline-flex items-center gap-2">
            <BudgetGauge value={entry.p95_ms} budgetMs={budget} label={`p95 budget under ${formatDuration(budget)}`} />
            <span className="sr-only">p95 budget under {formatDuration(budget)}</span>
          </span>
        )}
      </td>
    </tr>
  )
}

const LIFE: { measure: Histogram['measure']; title: string; budget: number | null; budgetText: string; read: (s: MetricsSnapshot) => Quantiles; seconds?: boolean }[] = [
  {
    measure: 'post_to_first_alert_ms',
    title: 'Post to first alert',
    budget: BUDGETS.postToAlert,
    budgetText: 'Budget under 1 s',
    read: (s) => s.post_to_first_alert_ms,
  },
  {
    measure: 'alert_to_delivered_ms',
    title: 'Alert to phone',
    budget: BUDGETS.alertToPhoneP95,
    budgetText: 'Budget p50 under 3 s, p95 under 8 s. Real phones only.',
    read: (s) => s.alert_to_delivered_ms,
  },
  {
    measure: 'alert_to_accepted_s',
    title: 'Alert to accepted',
    budget: null,
    budgetText: 'No budget: this is people deciding.',
    read: (s) => s.alert_to_accepted_s,
    seconds: true,
  },
]

function LifeOfARequest({ snapshot }: { snapshot: MetricsSnapshot | undefined }) {
  const admin = useMe().data?.is_admin ?? false
  const histograms = useHistograms(admin)
  const byMeasure = new Map(histograms.data?.map((entry) => [entry.measure, entry]))
  return (
    <PageSection title="Life of a request">
      <div className="grid gap-8 md:grid-cols-3">
        {LIFE.map((entry) => {
          const histogram = byMeasure.get(entry.measure)
          const quantiles = snapshot ? entry.read(snapshot) : null
          const scale = entry.seconds ? 1000 : 1
          const p50 = quantiles?.p50 === null || quantiles?.p50 === undefined ? null : quantiles.p50 * scale
          const p95 = quantiles?.p95 === null || quantiles?.p95 === undefined ? null : quantiles.p95 * scale
          return (
            <section key={entry.measure} aria-label={entry.title}>
              <h3 className="text-base font-semibold text-ink">{entry.title}</h3>
              <dl className="mt-2 flex gap-6 text-sm">
                <div>
                  <dt className="text-ink-2">Measured</dt>
                  <dd className="text-lg text-ink tabular-nums">{quantiles ? formatCount(quantiles.count) : NO_DATA}</dd>
                </div>
                <div>
                  <dt className="text-ink-2">p50</dt>
                  <dd className="text-lg text-ink tabular-nums">
                    <Ms value={p50} budget={entry.measure === 'alert_to_delivered_ms' ? BUDGETS.alertToPhoneP50 : undefined} />
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-2">p95</dt>
                  <dd className="text-lg text-ink tabular-nums">
                    <Ms value={p95} budget={entry.budget ?? undefined} />
                  </dd>
                </div>
              </dl>
              <div className="mt-3">
                {histogram && histogram.count > 0 ? (
                  <HistogramBars histogram={histogram} budget={entry.budget === null ? null : entry.budget / scale} />
                ) : (
                  <p className="text-sm text-ink-2">Nothing measured yet.</p>
                )}
              </div>
              <p className="mt-2 text-xs text-ink-2">{entry.budgetText}</p>
            </section>
          )
        })}
      </div>
    </PageSection>
  )
}

function Database() {
  const admin = useMe().data?.is_admin ?? false
  const top = useTopQueries(admin)
  return (
    <PageSection title="Database" aside={<p className="text-sm text-ink-2">Top statements by total time, from pg_stat_statements</p>}>
      {!top.data ? (
        <p className="text-base text-ink-2">Reading the statistics</p>
      ) : (
        <div role="region" aria-label="Top statements, scrolls sideways" tabIndex={0} className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse">
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Statement
                </th>
                <th scope="col" className={TH_NUM}>
                  Calls
                </th>
                <th scope="col" className={TH_NUM}>
                  Mean
                </th>
                <th scope="col" className={`${TH_NUM} pr-0`}>
                  Total
                </th>
              </tr>
            </thead>
            <tbody>
              {top.data.map((query) => (
                <tr key={query.query}>
                  <td className={`${TD} max-w-0 w-full`}>
                    <p title={query.query} className="line-clamp-2 text-sm break-all text-ink">
                      {query.query}
                    </p>
                  </td>
                  <td className={TD_NUM}>{formatCount(query.calls)}</td>
                  <td className={TD_NUM}>{formatDuration(query.mean_ms)}</td>
                  <td className={`${TD_NUM} pr-0`}>{formatDuration(query.total_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageSection>
  )
}
