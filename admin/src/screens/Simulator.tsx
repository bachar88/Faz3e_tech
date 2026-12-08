import { useId, useState } from 'react'

import {
  isProdApi,
  SIM_DEFAULTS,
  type SimSettings,
  type SimStatus,
  useSeed,
  useSimStatus,
  useStartSim,
  useStopSim,
} from '../api/dev'
import { Page, PageSection } from '../components/Page'
import { formatClock, formatCount, formatDuration } from '../lib/format'
import { FIELD, PRIMARY, SECONDARY } from '../lib/ui'

const COUNTERS: [keyof SimStatus['counters'], string][] = [
  ['posted', 'Posted'],
  ['alerts', 'Alerts'],
  ['delivered', 'Delivered'],
  ['opened', 'Opened'],
  ['accepted', 'Accepted'],
  ['missed', 'Too late'],
  ['declined', 'Not now'],
  ['ignored', 'Ignored'],
  ['confirmed', 'Confirmed'],
  ['rated', 'Rated'],
  ['errors', 'Errors'],
]

export default function Simulator() {
  const status = useSimStatus()
  if (status.error && isProdApi(status.error)) {
    return (
      <Page title="Simulator">
        <p className="text-base text-ink-2">The simulator runs only against a dev API: prod has no /dev routes.</p>
      </Page>
    )
  }
  return (
    <Page title="Simulator">
      <Seed />
      {status.data ? (
        <Run status={status.data} />
      ) : (
        <PageSection title="Simulation">
          {status.error ? (
            <p role="alert" className="text-base text-ink">
              {status.error.message}
            </p>
          ) : (
            <p className="text-base text-ink-2">Reading the simulator</p>
          )}
        </PageSection>
      )}
      <Counters status={status.data} />
    </Page>
  )
}

function NumberField({
  label,
  hint,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string
  hint: string
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}) {
  const id = useId()
  const hintId = useId()
  return (
    <div>
      <label htmlFor={id} className="text-sm text-ink">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-describedby={hintId}
        onChange={(event) => onChange(Number(event.target.value))}
        className={`${FIELD} mt-1 tabular-nums`}
      />
      <p id={hintId} className="mt-1 text-xs text-ink-2">
        {hint}
      </p>
    </div>
  )
}

function Seed() {
  const seed = useSeed()
  const [helpers, setHelpers] = useState(5000)
  const [requests, setRequests] = useState(300)
  return (
    <PageSection title="Seed the city">
      <p className="max-w-2xl text-base text-ink-2">
        Simulated helpers and requests around Grand Tunis (60%), Sfax and Sousse (20% each). Seeding again replaces the
        simulated ones only: real accounts and their requests stay.
      </p>
      <form
        className="mt-4 grid max-w-2xl gap-4 md:grid-cols-[1fr_1fr_auto] md:items-start"
        onSubmit={(event) => {
          event.preventDefault()
          seed.mutate({ helpers, requests, replace: true })
        }}
      >
        <NumberField label="Helpers" hint="0 to 20,000" value={helpers} min={0} max={20000} step={1} onChange={setHelpers} />
        <NumberField label="Requests" hint="0 to 5,000" value={requests} min={0} max={5000} step={1} onChange={setRequests} />
        <button type="submit" disabled={seed.isPending} className={`${SECONDARY} md:mt-6`}>
          {seed.isPending ? 'Seeding' : 'Seed the city'}
        </button>
      </form>
      <p aria-live="polite" className="mt-3 text-base text-ink">
        {seed.data &&
          `Seeded ${formatCount(seed.data.helpers)} helpers and ${formatCount(seed.data.requests)} requests in ${formatDuration(seed.data.took_ms)}.`}
        {seed.error && seed.error.message}
      </p>
    </PageSection>
  )
}

function Run({ status }: { status: SimStatus }) {
  const start = useStartSim()
  const stop = useStopSim()
  const [settings, setSettings] = useState<SimSettings>(status.settings ?? SIM_DEFAULTS)
  const running = status.running
  const set = (key: keyof SimSettings) => (value: number) => setSettings((old) => ({ ...old, [key]: value }))
  const error = start.error ?? stop.error

  return (
    <PageSection
      title="Simulation"
      aside={
        <p className="text-sm text-ink-2" aria-live="polite">
          {running && status.started_at
            ? `Running since ${formatClock(status.started_at)}`
            : 'Stopped'}
        </p>
      }
    >
      <p className="max-w-2xl text-base text-ink-2">
        Simulated people post; simulated helpers get their alerts, open some, and accept or say not now; authors confirm
        and rate. Every step goes through the real routes, so the Cockpit and the Inspector measure it. Waiting times are
        divided by the time scale.
      </p>
      <form
        className="mt-4 grid max-w-3xl gap-4 md:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault()
          start.mutate(settings)
        }}
      >
        <NumberField
          label="Posts per minute"
          hint="Real time, 0.5 to 600"
          value={settings.posts_per_min}
          min={0.5}
          max={600}
          step={0.5}
          onChange={set('posts_per_min')}
        />
        <NumberField
          label="Accept probability"
          hint="For an opened alert, 0 to 1"
          value={settings.accept_prob}
          min={0}
          max={1}
          step={0.05}
          onChange={set('accept_prob')}
        />
        <NumberField
          label="Time scale"
          hint="1 to 100: 10 makes a 90 s wait 9 s"
          value={settings.time_scale}
          min={1}
          max={100}
          step={1}
          onChange={set('time_scale')}
        />
        <div className="flex flex-wrap gap-3 md:col-span-3">
          <button type="submit" disabled={start.isPending} className={PRIMARY}>
            {running ? 'Restart simulation' : 'Start simulation'}
          </button>
          <button type="button" disabled={!running || stop.isPending} onClick={() => stop.mutate()} className={SECONDARY}>
            Stop simulation
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-base text-ink">
          {error.message}
        </p>
      )}
    </PageSection>
  )
}

function Counters({ status }: { status: SimStatus | undefined }) {
  return (
    <PageSection title="Counters" aside={<p className="text-sm text-ink-2">Since the simulation last started</p>}>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4 lg:grid-cols-6">
        {COUNTERS.map(([key, label]) => (
          <div key={key} className="border-t border-rule pt-2">
            <dt className="text-sm text-ink-2">{label}</dt>
            <dd className="text-xl text-ink tabular-nums">{status ? formatCount(status.counters[key]) : '—'}</dd>
          </div>
        ))}
      </dl>
    </PageSection>
  )
}
