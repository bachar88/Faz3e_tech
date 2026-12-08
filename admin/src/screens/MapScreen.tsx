import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Link, Outlet, useMatch, useNavigate } from 'react-router'

import { type HistoryKey, type MetricsSnapshot, routeOf, useAdminRequests, useLiveMetrics, useMetricHistory, useTimeline } from '../api/admin'
import { useMe } from '../api/auth'
import { type BBox, clampBBox, GRAND_TUNIS, type Readiness, usePins, useReadiness } from '../api/queries'
import { useMyAlerts } from '../api/helper'
import { useRequest, useRequestLocation } from '../api/requests'
import { prefetchSheets } from '../app/sheets'
import { InvertedChip, LedgerRail, LedgerSheet, type LedgerMeasure, type LedgerStatus } from '../components/Ledger'
import { LifecycleTrack } from '../components/LifecycleTrack'
import { formatCount } from '../lib/format'
import { BUDGETS } from '../lib/budgets'
import { LIFECYCLE_STEPS, lifecycleTimings } from '../lib/lifecycle'
import { isAuthor, isLive } from '../lib/requests'
import type { CanvasControls, Focus } from '../map/MapCanvas'
import { MapCredits } from '../map/MapCredits'
import { useLivePins } from '../realtime/live'
import { type Inset, type LonLat, type MapControls, NO_INSET, type ZoneShape } from './mapControls'

const mapChunk = import('../map/MapCanvas')
const MapCanvas = lazy(() => mapChunk)

const VIEW_DEBOUNCE_MS = 250

function measuredRows(
  snapshot: MetricsSnapshot | undefined,
  history: Record<HistoryKey, number[]>,
): LedgerMeasure[] {
  return [
    { id: 'pins-live', label: 'Pins live', kind: 'count', value: snapshot?.pins_live ?? null },
    {
      id: 'pins-p95',
      label: 'GET /pins p95',
      kind: 'duration',
      value: routeOf(snapshot, 'GET /pins')?.p95_ms ?? null,
      budget: { ms: BUDGETS.pinsP95, label: 'Budget under 50 ms' },
      series: history['pins-p95'],
    },
    {
      id: 'post-to-alert',
      label: 'Post to alert p95',
      kind: 'duration',
      value: snapshot?.post_to_first_alert_ms.p95 ?? null,
      budget: { ms: BUDGETS.postToAlert, label: 'Budget under 1 s' },
      series: history['post-to-alert'],
    },
    {
      id: 'alert-to-phone',
      label: 'Alert to phone p50',
      kind: 'duration',
      value: snapshot?.alert_to_delivered_ms.p50 ?? null,
      budget: { ms: BUDGETS.alertToPhoneP50, label: 'Budget p50 under 3 s' },
      series: history['alert-to-phone'],
    },
  ]
}

function apiRow(status: Readiness): LedgerStatus {
  const value =
    status.state === 'ready' ? 'Ready' : status.state === 'offline' ? <InvertedChip>Offline</InvertedChip> : 'Checking'
  return { id: 'api', label: 'API', value }
}

const NO_TIMINGS = LIFECYCLE_STEPS.map(() => null)
const SIGNED_OUT_OF_MEASURES: LedgerStatus = { id: 'measures', label: 'Measurements', value: 'Admins only' }

function whenIdle(effect: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(effect, { timeout: 2000 })
    return () => window.cancelIdleCallback(handle)
  }
  const timer = window.setTimeout(effect, 1000)
  return () => window.clearTimeout(timer)
}

export function MapScreen() {
  const navigate = useNavigate()
  const selectedId = useMatch('/r/:id')?.params.id ?? null
  const composing = useMatch('/post') !== null
  const helping = useMatch('/helper') !== null
  const organizing = useMatch('/org') !== null
  const listing = useMatch('/list') !== null
  const reviewing = useMatch('/review') !== null
  const asking = useMatch('/assistant') !== null
  const sheetOpen = composing || helping || organizing || reviewing || asking || listing || selectedId !== null

  const [bbox, setBbox] = useState<BBox>(GRAND_TUNIS)
  const [pendingView, setPendingView] = useState<BBox | null>(null)
  const [liveView, setLiveView] = useState<BBox | null>(null)
  const [zones, setZonesState] = useState<ZoneShape[]>([])
  const onPick = useRef<((point: LonLat) => void) | null>(null)
  const [picking, setPicking] = useState(false)
  const [aim, setAim] = useState<LonLat | null>(null)
  const [inset, setInsetState] = useState<Inset>(NO_INSET)
  const [canvas, setCanvas] = useState<CanvasControls | null>(null)

  const pins = usePins(bbox)
  const readiness = useReadiness()
  const me = useMe()
  const alerts = useMyAlerts(Boolean(me.data))
  const unanswered = alerts.data?.alerts.length ?? 0
  const selected = useRequest(selectedId)
  const request = selected.data
  const mine = request !== undefined && isAuthor(request, me.data?.nickname)
  const accepted = request !== undefined && (alerts.data?.active.some((entry) => entry.id === request.id) ?? false)
  const showExact = (mine || accepted) && request !== undefined && isLive(request)
  const location = useRequestLocation(selectedId, showExact)
  const exact = showExact ? (location.data?.exact ?? null) : null
  const focus = useMemo<Focus | null>(() => {
    if (!request || !exact) return null
    const { id, category, need, urgency, status, is_official, lon, lat, radius_m } = request
    const pin = { id, category, need, urgency, status, is_official, lon, lat, radius_m }
    return { role: mine ? 'author' : 'helper', exact, pin }
  }, [request, exact, mine])

  useEffect(() => {
    if (!pendingView) return
    const timer = window.setTimeout(() => {
      setBbox(clampBBox(pendingView))
      setLiveView(pendingView)
    }, VIEW_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [pendingView])
  const onView = useCallback((view: BBox) => setPendingView(view), [])
  useLivePins(liveView)

  useEffect(() => whenIdle(prefetchSheets), [])

  const setInset = useCallback(
    (next: Inset) =>
      setInsetState((previous) => (previous.left === next.left && previous.bottom === next.bottom ? previous : next)),
    [],
  )

  const revealed = useRef<string | null>(null)
  const targetId = selected.data?.id ?? null
  const revealSelected = useEffectEvent(() => {
    if (!selected.data || !canvas) return
    revealed.current = selected.data.id
    canvas.reveal({ lon: selected.data.lon, lat: selected.data.lat })
  })
  useEffect(() => {
    if (!targetId || !canvas || revealed.current === targetId) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => revealSelected())
    })
    return () => cancelAnimationFrame(frame)
  }, [targetId, canvas])
  useEffect(() => {
    if (selectedId === null) revealed.current = null
  }, [selectedId])

  const arrived = useRef<string | null>(null)
  const goingTo = focus?.role === 'helper' ? focus : null
  useEffect(() => {
    if (!goingTo || !canvas || arrived.current === goingTo.pin.id) return
    arrived.current = goingTo.pin.id
    canvas.reveal(goingTo.exact)
  }, [goingTo, canvas])

  const setZones = useCallback((next: ZoneShape[]) => setZonesState(next), [])
  const pick = useCallback((handler: ((point: LonLat) => void) | null) => {
    onPick.current = handler
    setPicking(handler !== null)
  }, [])
  const picked = useCallback((point: LonLat) => onPick.current?.(point), [])

  const admin = me.data?.is_admin ?? false
  const metrics = useLiveMetrics(admin)
  const history = useMetricHistory((state) => state.series)
  const newest = useAdminRequests(1, admin && selectedId === null)
  const trackedId = selectedId ?? newest.data?.[0]?.id ?? null
  const timeline = useTimeline(trackedId, admin)
  const events = timeline.data?.events
  const timings = useMemo(() => (events ? lifecycleTimings(events) : NO_TIMINGS), [events])
  const features = pins.data?.features
  const inViewPins = useMemo(() => features?.map((feature) => feature.properties) ?? [], [features])

  const controls = useMemo<MapControls>(
    () => ({
      aim,
      setInset,
      moveTo: (point, zoom) => canvas?.moveTo(point, zoom),
      setZones,
      pick,
      pins: inViewPins,
      lifecycle: timings,
    }),
    [aim, setInset, canvas, setZones, pick, inViewPins, timings],
  )

  const inView = pins.data?.features.length ?? null
  const rows = [
    { id: 'pins-in-view', label: 'Pins in view', href: '/list', kind: 'count', value: inView } satisfies LedgerMeasure,
    ...(admin ? measuredRows(metrics.data, history) : [SIGNED_OUT_OF_MEASURES]),
    apiRow(readiness),
  ]

  return (
    <>
      <div className="relative flex min-h-0 flex-1">
        <section aria-label="Map" className="relative min-w-0 flex-1 overflow-hidden bg-limewash">
          <Suspense fallback={null}>
            <MapCanvas
              pins={pins.data}
              selectedId={selectedId}
              focus={focus}
              zones={zones}
              picking={picking}
              inset={inset}
              onView={onView}
              onAim={setAim}
              onPinClick={(id) => navigate(`/r/${id}`)}
              onPick={picked}
              onReady={setCanvas}
            />
          </Suspense>
          <MapCredits />
          {inView === 0 && !sheetOpen && (
            <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 px-6 text-center text-base text-ink-2">
              No pins here yet. Post a request or start the simulator.
            </p>
          )}
          {composing && <Crosshair inset={inset} />}
          {!sheetOpen && (
            <div className="absolute bottom-20 left-3 z-10 flex gap-2 lg:bottom-6 lg:left-6">
              <Link
                to="/post"
                className="rounded-control bg-ink px-4 py-2.5 text-base text-paper shadow-float hover:bg-ink/90"
              >
                Post request
              </Link>
              <Link
                to="/helper"
                className="flex items-center gap-2 rounded-control bg-paper px-4 py-2.5 text-base text-ink shadow-float hover:bg-limewash"
              >
                Helper panel
                {unanswered > 0 && (
                  <span className="rounded-chip bg-ink px-2 text-sm text-paper tabular-nums">
                    <span className="sr-only">, alerts: </span>
                    {formatCount(unanswered)}
                  </span>
                )}
              </Link>
            </div>
          )}
          {!sheetOpen && (
            <Link
              to="/assistant"
              aria-label="Assistant"
              title="Ask the assistant"
              className="absolute right-3 bottom-20 z-10 flex size-11 items-center justify-center gap-2 rounded-chip bg-paper text-base text-ink shadow-float hover:bg-limewash md:w-auto md:rounded-control md:px-4 lg:right-6 lg:bottom-6"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 shrink-0">
                <path
                  d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v6.5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H4A1.5 1.5 0 0 1 2.5 12.5V6A1.5 1.5 0 0 1 4 4.5Z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="hidden md:inline">Assistant</span>
            </Link>
          )}
          <LedgerSheet rows={rows} className="lg:hidden" />
          <Outlet context={controls} />
        </section>
        <LedgerRail rows={rows} className="hidden lg:flex" />
      </div>
      <LifecycleTrack timings={timings} className="hidden md:flex" />
    </>
  )
}

function Crosshair({ inset }: { inset: Inset }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 size-8 -translate-x-1/2 -translate-y-1/2 text-ink"
      style={{
        left: `calc(${inset.left}px + (100% - ${inset.left}px) / 2)`,
        top: `calc((100% - ${inset.bottom}px) / 2)`,
      }}
    >
      <svg viewBox="-16 -16 32 32" className="size-full overflow-visible">
        <circle r="9" fill="none" stroke="#fff" strokeWidth="4" />
        <circle r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M0,-15 V-5 M0,5 V15 M-15,0 H-5 M5,0 H15" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
        <path d="M0,-15 V-5 M0,5 V15 M-15,0 H-5 M5,0 H15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle r="1.8" fill="currentColor" />
      </svg>
    </div>
  )
}
