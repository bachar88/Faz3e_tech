import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'

import { type DevExact, isProdApi, useDevExact, usePrivacyAudit } from '../api/dev'
import { GRAND_TUNIS, usePins } from '../api/queries'
import { Page, PageSection } from '../components/Page'
import { CATEGORY_SHADES } from '../lib/catalog'
import { formatCount } from '../lib/format'
import { PRIMARY, SECONDARY } from '../lib/ui'

const METRES_PER_DEGREE = 111_320
const FUZZ_LIMIT_M = 180

export default function Privacy() {
  return (
    <Page title="Privacy">
      <Check />
      <RoughArea />
    </Page>
  )
}

function Check() {
  const audit = usePrivacyAudit()
  const [params, setParams] = useSearchParams()
  const { mutate } = audit

  useEffect(() => {
    if (params.get('run') !== '1') return
    setParams({}, { replace: true })
    mutate()
  }, [params, setParams, mutate])

  const result = audit.data
  return (
    <PageSection title="Privacy check">
      <p className="max-w-2xl text-base text-ink-2">
        Reads every GET route as anonymous, as an unrelated user and as an admin, and the last 500 live events, looking
        for exact points, emails, user ids, help zones and positions.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => audit.mutate()} disabled={audit.isPending} className={PRIMARY}>
          {audit.isPending ? 'Checking' : 'Run privacy check'}
        </button>
      </div>
      <div aria-live="polite" className="mt-4">
        {audit.error &&
          (isProdApi(audit.error) ? (
            <p className="text-base text-ink">The privacy check runs only against a dev API.</p>
          ) : (
            <p role="alert" className="text-base text-ink">
              {audit.error.message}
            </p>
          ))}
        {result &&
          (result.leaks.length === 0 ? (
            <p className="text-lg text-ink">
              No exact location found in {formatCount(result.responses_checked)} responses and{' '}
              {formatCount(result.ws_events_checked)} live events.
            </p>
          ) : (
            <div>
              <p className="inline-block rounded-chip bg-ink px-3 py-1 text-base text-paper">
                {result.leaks.length === 1 ? '1 leak found' : `${result.leaks.length} leaks found`} in{' '}
                {formatCount(result.responses_checked)} responses and {formatCount(result.ws_events_checked)} live events
              </p>
              <ul className="mt-3 list-disc pl-5">
                {result.leaks.map((leak) => (
                  <li key={`${leak.what}|${leak.where}`} className="text-base text-ink">
                    {leak.what.charAt(0).toUpperCase() + leak.what.slice(1)} appears in {leak.where}.
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </div>
    </PageSection>
  )
}

function RoughArea() {
  const pins = usePins(GRAND_TUNIS)
  const candidates = [...(pins.data?.features ?? [])]
    .filter((feature) => !feature.properties.is_official)
    .sort((a, b) => b.properties.created_at.localeCompare(a.properties.created_at))
  const [index, setIndex] = useState(0)
  const pin = candidates.length ? candidates[index % candidates.length].properties : null
  const exact = useDevExact(pin?.id ?? null)

  return (
    <PageSection
      title="Rough area"
      aside={
        candidates.length > 1 && (
          <button type="button" onClick={() => setIndex((value) => value + 1)} className={SECONDARY}>
            Show another
          </button>
        )
      }
    >
      <p className="max-w-2xl text-base text-ink-2">
        Everyone sees a 300 m circle drawn once around a point up to 180 m from the real one. Only the author and
        the helper who accepts see the exact point. Here, for simulated people only, both are shown.
      </p>
      <div className="mt-4">
        {!pin ? (
          <p className="text-base text-ink-2">No pins in Grand Tunis. Seed the city or start the simulator.</p>
        ) : exact.isPending ? (
          <p className="text-base text-ink-2">Reading {pin.title}</p>
        ) : exact.error ? (
          <p className="text-base text-ink-2">
            {isProdApi(exact.error) && exact.error.message.startsWith('No simulated')
              ? `“${pin.title}” was posted by a real person: its exact point stays private.`
              : isProdApi(exact.error)
                ? 'This view needs a dev API.'
                : exact.error.message}
          </p>
        ) : (
          <Diagram title={pin.title} hue={CATEGORY_SHADES[pin.category][1]} exact={exact.data} />
        )}
      </div>
    </PageSection>
  )
}

const VIEW_M = 380

function Diagram({ title, hue, exact }: { title: string; hue: string; exact: DevExact }) {
  const lat = (exact.public.lat * Math.PI) / 180
  const east = (exact.exact.lon - exact.public.lon) * METRES_PER_DEGREE * Math.cos(lat)
  const north = (exact.exact.lat - exact.public.lat) * METRES_PER_DEGREE
  const x = east
  const y = -north
  return (
    <figure className="m-0 grid items-center gap-6 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <svg
        role="img"
        aria-label={`The exact point lies ${exact.offset_m.toFixed(0)} m from the centre of the ${exact.radius_m} m rough area.`}
        viewBox={`${-VIEW_M} ${-VIEW_M} ${VIEW_M * 2} ${VIEW_M * 2}`}
        className="aspect-square w-full max-w-80 rounded-sheet border border-rule bg-limewash"
      >
        <circle r={exact.radius_m} fill={hue} fillOpacity="0.1" stroke={hue} strokeWidth="4" strokeDasharray="14 10" />
        <circle r={FUZZ_LIMIT_M} fill="none" stroke="var(--color-ink-2)" strokeWidth="2" strokeDasharray="3 8" />
        <circle r="7" fill={hue} />
        <g transform={`translate(${x} ${y})`} stroke="var(--color-ink)" strokeWidth="4" strokeLinecap="round">
          <line x1="-22" x2="-8" y1="0" y2="0" />
          <line x1="8" x2="22" y1="0" y2="0" />
          <line x1="0" x2="0" y1="-22" y2="-8" />
          <line x1="0" x2="0" y1="8" y2="22" />
        </g>
        <line x1={-VIEW_M + 30} x2={-VIEW_M + 130} y1={VIEW_M - 30} y2={VIEW_M - 30} stroke="var(--color-ink)" strokeWidth="3" />
        <text x={-VIEW_M + 30} y={VIEW_M - 44} className="fill-ink-2" fontSize="26">
          100 m
        </text>
      </svg>
      <figcaption>
        <p className="text-base text-ink">{title}</p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-base">
          <dt className="text-ink-2">Exact point to centre</dt>
          <dd className="text-ink tabular-nums">{exact.offset_m.toFixed(1)} m</dd>
          <dt className="text-ink-2">Most it may be</dt>
          <dd className="text-ink tabular-nums">{FUZZ_LIMIT_M} m</dd>
          <dt className="text-ink-2">Rough area radius</dt>
          <dd className="text-ink tabular-nums">{exact.radius_m} m</dd>
        </dl>
        <p className="mt-3 text-sm text-ink-2">
          The ink crosshair is the exact point; the filled dot is the centre everyone sees; the dotted ring is the 180 m
          limit.
        </p>
      </figcaption>
    </figure>
  )
}
