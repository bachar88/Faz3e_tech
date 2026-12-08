import { Link, useNavigate, useParams } from 'react-router'

import {
  type AdminRequest,
  type Timeline,
  type TimelineAlert,
  type TimelineEvent,
  type TimelineWave,
  useAdminRequests,
  useTimeline,
} from '../api/admin'
import { useMe } from '../api/auth'
import { useMeta } from '../api/requests'
import { AdminOnly, Page, PageSection } from '../components/Page'
import { PinGlyph } from '../components/PinGlyph'
import { TrustBars } from '../components/TrustBars'
import { CATEGORY_LABEL } from '../lib/catalog'
import { cx } from '../lib/cx'
import { QUIET } from '../lib/ui'
import { formatClock, formatCount, formatDuration, NO_DATA } from '../lib/format'
import { LIFECYCLE_STEPS, lifecycleTimings } from '../lib/lifecycle'

const LIST_SIZE = 50
const STATUS: Record<AdminRequest['status'], string> = {
  open: 'Open',
  accepted: 'Taken',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  expired: 'Expired',
}
const SCORE_PARTS = [
  { key: 'proximity', label: 'Proximity', weight: 0.45 },
  { key: 'skill', label: 'Skill', weight: 0.25 },
  { key: 'trust', label: 'Trust', weight: 0.2 },
  { key: 'response', label: 'Response', weight: 0.1 },
] as const
const PUSH: Record<NonNullable<TimelineAlert['push_status']>, string> = {
  sent: 'Pushed',
  simulated: 'Simulated',
  no_subscription: 'No device',
  failed: 'Push failed',
  gone: 'Device gone',
}

export default function Inspector() {
  return (
    <Page title="Inspector">
      <AdminOnly what="Request timelines">
        <Workbench />
      </AdminOnly>
    </Page>
  )
}

function Workbench() {
  const { id = null } = useParams()
  const admin = useMe().data?.is_admin ?? false
  const list = useAdminRequests(LIST_SIZE, admin)
  const selected = id ?? list.data?.[0]?.id ?? null
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div className={cx(id !== null && 'hidden lg:block')}>
        <RecentList requests={list.data} selected={selected} loading={list.isPending} />
      </div>
      <div className={cx('min-w-0', id === null && 'hidden lg:block')}>
        {id !== null && (
          <Link to="/inspector" className={`${QUIET} mb-4 inline-block lg:hidden`}>
            All recent requests
          </Link>
        )}
        {selected ? <Detail id={selected} /> : null}
      </div>
    </div>
  )
}

function RecentList({
  requests,
  selected,
  loading,
}: {
  requests: AdminRequest[] | undefined
  selected: string | null
  loading: boolean
}) {
  return (
    <nav aria-label="Recent requests">
      <h2 className="border-b border-rule pb-2 text-lg font-semibold text-ink">Recent requests</h2>
      {loading ? (
        <p className="mt-3 text-base text-ink-2">Reading the newest requests</p>
      ) : !requests?.length ? (
        <p className="mt-3 text-base text-ink-2">No requests yet. Post one or start the simulator.</p>
      ) : (
        <ol className="max-h-[70dvh] overflow-y-auto">
          {requests.map((request) => (
            <li key={request.id}>
              <Link
                to={`/inspector/${request.id}`}
                aria-current={request.id === selected ? 'page' : undefined}
                className={cx(
                  'flex items-start gap-3 border-b border-rule px-2 py-3 hover:bg-paper',
                  request.id === selected && 'bg-paper shadow-[inset_2px_0_0_var(--color-harbor)]',
                )}
              >
                <PinGlyph
                  category={request.category}
                  need={request.need}
                  urgency={request.urgency}
                  taken={request.status === 'accepted'}
                  official={request.is_official}
                  className="mt-0.5 h-8 w-6 shrink-0"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base text-ink">{request.title}</span>
                  <span className="block text-sm text-ink-2">
                    {STATUS[request.status]}, {formatClock(request.created_at)}
                    {request.area_label ? `, ${request.area_label}` : ''}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm text-ink-2 tabular-nums">
                  <span className="block">{formatCount(request.alerted)} alerted</span>
                  <span className="block">
                    {request.post_to_first_alert_ms === null ? NO_DATA : formatDuration(request.post_to_first_alert_ms)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </nav>
  )
}

function Detail({ id }: { id: string }) {
  const admin = useMe().data?.is_admin ?? false
  const timeline = useTimeline(id, admin)
  const meta = useMeta()
  const navigate = useNavigate()
  if (timeline.isPending) return <p className="text-base text-ink-2">Reading its timeline</p>
  if (timeline.error || !timeline.data) {
    return <p className="text-base text-ink-2">{timeline.error?.message ?? 'This request is gone.'}</p>
  }
  const { request, events, waves, alerts } = timeline.data
  const need =
    meta.data?.categories.find((entry) => entry.id === request.category)?.needs.find((entry) => entry.id === request.need)
      ?.label ?? request.need
  return (
    <div className="flex flex-col gap-10">
      <header className="flex items-start gap-4">
        <PinGlyph
          category={request.category}
          need={request.need}
          urgency={request.urgency}
          taken={request.status === 'accepted'}
          official={request.is_official}
          className="h-12 w-9 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink-2">
            {CATEGORY_LABEL[request.category]}, {need}, urgency {request.urgency}
          </p>
          <h2 className="text-lg font-semibold text-ink">{request.title}</h2>
          <p className="mt-1 text-sm text-ink-2">
            {STATUS[request.status]}. Posted by {request.author.nickname} at {formatClock(request.created_at)}
            {request.area_label ? ` in ${request.area_label}` : ''}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate(`/r/${request.id}`)}
          className="shrink-0 rounded-control border border-rule bg-paper px-3 py-1.5 text-sm text-ink hover:border-ink-2"
        >
          Show on map
        </button>
      </header>
      {events.length === 0 ? (
        <PageSection title="Life of this request">
          <p className="max-w-prose text-base text-ink-2">
            This request was seeded, so nothing about it was measured. Requests posted by a person or by the
            simulator have a full timeline.
          </p>
        </PageSection>
      ) : (
        <>
          <Steps timeline={timeline.data} />
          <Events events={events} />
          <Waves waves={waves} />
          <Alerted alerts={alerts} />
        </>
      )}
    </div>
  )
}

function Steps({ timeline }: { timeline: Timeline }) {
  const timings = lifecycleTimings(timeline.events)
  return (
    <PageSection title="Life of this request">
      <ol className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
        {LIFECYCLE_STEPS.map((step, index) => {
          const ms = timings[index]
          return (
            <li key={step} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className={cx(
                  'grid size-5 shrink-0 place-items-center rounded-chip text-xs',
                  ms === null ? 'border border-ink-2 text-ink-2' : 'bg-ink text-paper',
                )}
              >
                {index + 1}
              </span>
              <span>
                <span className="block text-sm text-ink">{step}</span>
                <span className="block text-base text-ink tabular-nums">
                  {ms === null ? <span className="text-ink-2">Not yet</span> : formatDuration(ms)}
                </span>
              </span>
            </li>
          )
        })}
      </ol>
    </PageSection>
  )
}

function describe(event: TimelineEvent): string {
  const data = event.data as Record<string, unknown>
  const wave = typeof data.wave === 'number' ? data.wave : null
  switch (event.kind) {
    case 'posted':
      return data.official ? `Posted as an official request for ${String(data.capacity)} people` : 'Posted'
    case 'pinned':
      return 'Pinned on the map'
    case 'area_labeled':
      return `Area named ${String(data.label)}`
    case 'wave_matched':
      return `Wave ${wave} matched ${String(data.chosen)} of ${String(data.candidates)} helpers within ${Number(data.radius_m) / 1000} km in ${formatDuration(Number(data.query_ms))}`
    case 'alerts_sent':
      return `Wave ${wave} sent ${String(data.alerted)} alerts in ${formatDuration(Number(data.ms))}`
    case 'alert_delivered':
      return `An alert of wave ${wave} reached its phone after ${formatDuration(Number(data.ms))}`
    case 'alert_opened':
      return `An alert of wave ${wave} was opened after ${formatDuration(Number(data.ms))}`
    case 'accepted':
      return `${String(data.helper)} accepted${data.ms_since_alert === undefined ? '' : `, ${formatDuration(Number(data.ms_since_alert))} after their alert`}`
    case 'declined':
      return 'A helper said not now'
    case 'withdrawn':
      return `${String(data.helper)} withdrew${data.reopened ? ', and the request opened again' : ''}`
    case 'confirmed':
      return `Confirmed: ${Array.isArray(data.helpers) ? data.helpers.join(', ') : ''} helped`
    case 'rated':
      return `${String(data.helper)} rated ${String(data.stars)} of 5`
    case 'renewed':
      return 'Renewed'
    case 'cancelled':
      return data.by === 'moderation' ? 'Taken down by moderation' : 'Cancelled by its author'
    case 'expired':
      return 'Expired'
    case 'purged':
      return 'Exact point forgotten (retention)'
  }
}

function Events({ events }: { events: TimelineEvent[] }) {
  return (
    <PageSection title="Timeline" aside={<p className="text-sm text-ink-2">Time since posted</p>}>
      <ol>
        {events.map((event, index) => (
          <li key={index} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-4 border-b border-rule py-2">
            <span className="text-right text-base text-ink tabular-nums">{formatDuration(event.ms_since_posted)}</span>
            <span className="text-base text-ink">{describe(event)}</span>
          </li>
        ))}
      </ol>
    </PageSection>
  )
}

const TH = 'py-2 pl-4 text-right text-sm font-normal text-ink-2 first:pl-0 first:text-left'
const TD = 'border-t border-rule py-2 pl-4 text-right text-base text-ink tabular-nums first:pl-0 first:text-left'

function Waves({ waves }: { waves: TimelineWave[] }) {
  return (
    <PageSection title="Waves">
      {waves.length === 0 ? (
        <p className="text-base text-ink-2">No wave yet.</p>
      ) : (
        <div role="region" aria-label="Waves, scrolls sideways" tabIndex={0} className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr>
                {['Wave', 'Radius', 'Candidates', 'Alerted', 'Delivered', 'Opened', 'Accepted', 'Declined', 'Query'].map(
                  (label) => (
                    <th key={label} scope="col" className={TH}>
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {waves.map((wave) => (
                <tr key={wave.wave}>
                  <th scope="row" className={cx(TD, 'text-left font-normal')}>
                    {wave.wave}
                  </th>
                  <td className={TD}>{wave.radius_m / 1000} km</td>
                  <td className={TD}>{formatCount(wave.candidates)}</td>
                  <td className={TD}>{formatCount(wave.chosen)}</td>
                  <td className={TD}>{formatCount(wave.delivered)}</td>
                  <td className={TD}>{formatCount(wave.opened)}</td>
                  <td className={TD}>{formatCount(wave.accepted)}</td>
                  <td className={TD}>{formatCount(wave.declined)}</td>
                  <td className={TD}>{formatDuration(wave.query_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </PageSection>
  )
}

function Alerted({ alerts }: { alerts: TimelineAlert[] }) {
  return (
    <PageSection
      title="Alerted helpers"
      aside={<p className="text-sm text-ink-2">Score = 45% proximity + 25% skill + 20% trust + 10% response</p>}
    >
      {alerts.length === 0 ? (
        <p className="text-base text-ink-2">Nobody was alerted.</p>
      ) : (
        <ul>
          {alerts.map((alert) => (
            <li
              key={alert.alert_id}
              className="grid gap-x-6 gap-y-2 border-b border-rule py-3 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]"
            >
              <div>
                <p className="flex items-center gap-2 text-base text-ink">
                  {alert.helper.nickname}
                  <TrustBars level={alert.helper.trust_level} />
                </p>
                <p className="text-sm text-ink-2">
                  Wave {alert.wave}, {alert.distance_km} km, {alert.push_status ? PUSH[alert.push_status] : 'Sending'}
                  {alert.is_simulated && alert.push_status !== 'simulated' ? ', simulated' : ''}
                </p>
                <p className="text-sm text-ink-2">{answer(alert)}</p>
              </div>
              <div>
                <p className="text-sm text-ink-2">
                  Score <span className="text-ink tabular-nums">{alert.score.toFixed(3)}</span>
                </p>
                <dl className="mt-1 grid grid-cols-[5.5rem_minmax(0,1fr)_3rem] items-center gap-x-3 gap-y-1">
                  {SCORE_PARTS.map((part) => {
                    const value = alert.score_parts[part.key]
                    return (
                      <div key={part.key} className="contents">
                        <dt className="text-sm text-ink-2">{part.label}</dt>
                        <dd className="h-2 overflow-hidden rounded-chip bg-rule" aria-hidden="true">
                          <span className="block h-full bg-ink" style={{ width: `${Math.round(value * 100)}%` }} />
                        </dd>
                        <dd className="text-right text-sm text-ink tabular-nums">
                          {value.toFixed(2)}
                          <span className="sr-only">, weighs {part.weight * 100}%</span>
                        </dd>
                      </div>
                    )
                  })}
                </dl>
              </div>
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  )
}

function answer(alert: TimelineAlert): string {
  const since = (iso: string | null) => (iso ? formatDuration(Date.parse(iso) - Date.parse(alert.sent_at)) : null)
  const parts = []
  const delivered = since(alert.delivered_at)
  const opened = since(alert.opened_at)
  if (delivered) parts.push(`delivered after ${delivered}`)
  if (opened) parts.push(`opened after ${opened}`)
  if (alert.response) parts.push(`${alert.response} after ${since(alert.responded_at)}`)
  if (!parts.length) return 'No answer yet'
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}
