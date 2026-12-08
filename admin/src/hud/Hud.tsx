import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react'

import { API_BASE } from '../api/client'
import { getInFlight, subscribeInFlight } from '../api/inflight'
import { useUi } from '../app/ui'
import { InvertedChip } from '../components/Ledger'
import { PAGE_BUDGETS } from '../lib/budgets'
import { formatCount, formatDuration, NO_DATA } from '../lib/format'
import { QUIET } from '../lib/ui'
import { useVitals } from './vitals'

function useFps(): { now: number | null; lowest: number | null } {
  const [fps, setFps] = useState<{ now: number | null; lowest: number | null }>({ now: null, lowest: null })
  useEffect(() => {
    const recent: number[] = []
    let frames = 0
    let since = performance.now()
    let id = requestAnimationFrame(function frame(at) {
      frames += 1
      const span = at - since
      if (span >= 1000) {
        if (span < 2000) {
          recent.push((frames * 1000) / span)
          if (recent.length > 10) recent.shift()
          setFps({ now: recent[recent.length - 1], lowest: Math.min(...recent) })
        }
        frames = 0
        since = at
      }
      id = requestAnimationFrame(frame)
    })
    return () => cancelAnimationFrame(id)
  }, [])
  return fps
}

type LastCall = { path: string; end: number; total: number; app: number | null; db: number | null; queries: string }

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const SCRIPT_PATH = /\.(m?js|jsx|tsx?)$/
const MAPLIBRE = /maplibre|MapCanvas/

function useResources(): { jsBytes: number; scripts: number; last: LastCall | null } {
  const [state, setState] = useState<{ jsBytes: number; scripts: number; last: LastCall | null }>({
    jsBytes: 0,
    scripts: 0,
    last: null,
  })
  useEffect(() => {
    const apiRoot = new URL(API_BASE, location.href)
    const apiPrefix = apiRoot.href.replace(/\/$/, '')
    const apiPath = apiRoot.pathname.replace(/\/$/, '')
    let jsBytes = 0
    let scripts = 0
    let last: LastCall | null = null

    const take = (entries: PerformanceEntryList) => {
      for (const entry of entries as PerformanceResourceTiming[]) {
        const url = new URL(entry.name)
        if (entry.name.startsWith(`${apiPrefix}/`)) {
          if (last && entry.responseEnd <= last.end) continue
          const app = entry.serverTiming.find((timing) => timing.name === 'app')
          const db = entry.serverTiming.find((timing) => timing.name === 'db')
          last = {
            path: url.pathname.slice(apiPath.length).replace(UUID, '{id}'),
            end: entry.responseEnd,
            total: entry.duration,
            app: app?.duration ?? null,
            db: db?.duration ?? null,
            queries: db?.description ?? '',
          }
        } else if ((entry.initiatorType === 'script' || SCRIPT_PATH.test(url.pathname)) && !MAPLIBRE.test(entry.name)) {
          jsBytes += entry.transferSize
          scripts += 1
        }
      }
      setState({ jsBytes, scripts, last })
    }
    const observer = new PerformanceObserver((list) => take(list.getEntries()))
    observer.observe({ type: 'resource', buffered: true })
    return () => observer.disconnect()
  }, [])
  return state
}

function serverPart(call: LastCall): string {
  if (call.app === null) return 'No Server-Timing on it'
  const db = call.db === null ? '' : `, database ${formatDuration(call.db)}${call.queries ? ` in ${call.queries}` : ''}`
  return `Server ${formatDuration(call.app)}${db}`
}

function Row({ label, value, budget }: { label: string; value: ReactNode; budget?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-rule py-1.5">
      <dt className="text-sm text-ink-2">
        {label}
        {budget && <span className="block text-xs">{budget}</span>}
      </dt>
      <dd className="text-right text-base text-ink tabular-nums">{value}</dd>
    </div>
  )
}

function measured(value: number | null, text: (value: number) => string, over: (value: number) => boolean): ReactNode {
  if (value === null) {
    return (
      <>
        <span aria-hidden="true">{NO_DATA}</span>
        <span className="sr-only">No data yet</span>
      </>
    )
  }
  return over(value) ? <InvertedChip>{text(value)}</InvertedChip> : text(value)
}

export default function Hud() {
  const toggleHud = useUi((ui) => ui.toggleHud)
  const fps = useFps()
  const vitals = useVitals()
  const { jsBytes, scripts, last } = useResources()
  const inFlight = useSyncExternalStore(subscribeInFlight, getInFlight)
  const kb = jsBytes / 1024

  return (
    <aside
      aria-label="Performance HUD"
      className="fixed top-16 left-4 z-40 w-72 max-w-[calc(100vw-2rem)] rounded-sheet border border-rule bg-paper px-4 pt-3 pb-2 shadow-float"
    >
      <div className="flex items-baseline justify-between pb-1">
        <h2 className="text-sm text-ink">Performance</h2>
        <button type="button" onClick={toggleHud} className={QUIET}>
          Hide
        </button>
      </div>
      <dl>
        <Row
          label="Frames per second"
          budget={`${PAGE_BUDGETS.fps} or more while panning`}
          value={measured(fps.now, (value) => value.toFixed(0), (value) => value < PAGE_BUDGETS.fps)}
        />
        <Row
          label="Lowest, last 10 s"
          value={measured(fps.lowest, (value) => value.toFixed(0), (value) => value < PAGE_BUDGETS.fps)}
        />
        <Row
          label="LCP"
          budget={`Under ${formatDuration(PAGE_BUDGETS.lcpMs)}`}
          value={measured(vitals.lcp, formatDuration, (value) => value >= PAGE_BUDGETS.lcpMs)}
        />
        <Row
          label="INP"
          budget={`Under ${formatDuration(PAGE_BUDGETS.inpMs)}`}
          value={measured(vitals.inp, formatDuration, (value) => value >= PAGE_BUDGETS.inpMs)}
        />
        <Row
          label="CLS"
          budget={`Under ${PAGE_BUDGETS.cls}`}
          value={measured(vitals.cls, (value) => value.toFixed(3), (value) => value >= PAGE_BUDGETS.cls)}
        />
        <Row
          label="JS transferred"
          budget={`${formatCount(scripts)} files, without MapLibre; ${PAGE_BUDGETS.jsKb} KB or less`}
          value={measured(kb, (value) => `${value.toFixed(0)} KB`, (value) => value > PAGE_BUDGETS.jsKb)}
        />
        <Row label="API calls in flight" value={formatCount(inFlight)} />
        <Row
          label={last ? `Last call ${last.path}` : 'Last API call'}
          budget={last ? serverPart(last) : undefined}
          value={last ? `${formatDuration(last.total)} in all` : <span className="text-ink-2">{NO_DATA}</span>}
        />
      </dl>
    </aside>
  )
}
