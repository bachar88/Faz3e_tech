import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { type Me, useMe } from '../api/auth'
import type { Schemas } from '../api/client'
import {
  type AlertForHelper,
  reportPosition,
  useAccept,
  useDecline,
  useMyAlerts,
  useUpdateHelper,
  useUpdateZones,
} from '../api/helper'
import { useMeta } from '../api/requests'
import { MapSheet } from '../components/MapSheet'
import { PinGlyph } from '../components/PinGlyph'
import { Section } from '../components/Section'
import { SignInPrompt } from '../components/SignInPrompt'
import { CATEGORY_LABEL } from '../lib/catalog'
import { cx } from '../lib/cx'
import { formatAbout, formatClock, formatCount, formatKm } from '../lib/format'
import { FIELD, PRIMARY, QUIET, SECONDARY } from '../lib/ui'
import { enablePush, pushSupport } from '../push/subscribe'
import { type LonLat, useMapControls, type ZoneShape } from './mapControls'

type Skill = Schemas['SkillInfo']['id']

const MAX_ZONES = 2
const RADIUS_MIN_M = 500
const RADIUS_MAX_M = 10_000
const RADIUS_STEP_M = 500
const SAVE_DELAY_MS = 500

export default function HelperPanel() {
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const me = useMe()

  return (
    <MapSheet title="Helper panel" onClose={close}>
      {me.isPending ? (
        <p className="text-base text-ink-2">Checking who you are</p>
      ) : me.data ? (
        <div className="flex flex-col gap-8">
          <Availability me={me.data} />
          <Inbox />
          <Skills me={me.data} />
          <Reach me={me.data} />
          <Zones me={me.data} />
        </div>
      ) : (
        <SignInPrompt reason="Sign in to help people nearby." />
      )}
    </MapSheet>
  )
}

type Where =
  | { state: 'unknown' }
  | { state: 'finding' }
  | { state: 'shared' }
  | { state: 'denied' }
  | { state: 'failed' }

function currentPermission(): NotificationPermission {
  return 'Notification' in window ? Notification.permission : 'denied'
}

function Availability({ me }: { me: Me }) {
  const queryClient = useQueryClient()
  const update = useUpdateHelper()
  const [support] = useState(pushSupport)
  const [permission, setPermission] = useState(currentPermission)
  const [thisDevice, setThisDevice] = useState<boolean | null>(null)
  const [pushError, setPushError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [where, setWhere] = useState<Where>({ state: 'unknown' })
  const on = me.helper.available

  useEffect(() => {
    if (support !== 'supported') return
    let live = true
    void navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => live && setThisDevice(subscription !== null))
    return () => {
      live = false
    }
  }, [support])

  useEffect(() => {
    if (!on || !navigator.permissions) return
    let live = true
    navigator.permissions.query({ name: 'geolocation' }).then(
      (status) => live && status.state === 'granted' && setWhere((current) => (current.state === 'unknown' ? { state: 'shared' } : current)),
      () => {},
    )
    return () => {
      live = false
    }
  }, [on])

  const subscribeDevice = async () => {
    setPushError(null)
    const result = await enablePush()
    const now = currentPermission()
    setPermission(now)
    if (result.state === 'subscribed') setThisDevice(true)
    if (result.state === 'failed' && now !== 'denied') setPushError(`Push couldn't be turned on: ${result.message}`)
  }

  const shareWhere = () => {
    if (!('geolocation' in navigator)) {
      setWhere({ state: 'failed' })
      return
    }
    setWhere({ state: 'finding' })
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        reportPosition(coords.longitude, coords.latitude).then(
          () => setWhere({ state: 'shared' }),
          () => setWhere({ state: 'failed' }),
        ),
      (error) => setWhere({ state: error.code === error.PERMISSION_DENIED ? 'denied' : 'failed' }),
      { timeout: 15_000, maximumAge: 60_000 },
    )
  }

  const toggle = async () => {
    if (on) {
      update.mutate({ available: false })
      return
    }
    setBusy(true)
    if (support === 'supported') await subscribeDevice()
    update.mutate({ available: true }, { onSettled: () => setBusy(false) })
    shareWhere()
  }

  const addThisDevice = async () => {
    setBusy(true)
    await subscribeDevice()
    await queryClient.invalidateQueries({ queryKey: ['me'] })
    setBusy(false)
  }

  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby="availability-note"
        onClick={() => void toggle()}
        disabled={busy || update.isPending}
        className="flex w-full items-center justify-between gap-4 rounded-control text-left disabled:opacity-60"
      >
        <span className="text-lg font-semibold text-ink">I can help now</span>
        <span
          aria-hidden="true"
          className={cx(
            'relative h-6 w-10 shrink-0 rounded-chip transition-colors motion-reduce:transition-none',
            on ? 'bg-harbor' : 'bg-rule',
          )}
        >
          <span
            className={cx(
              'absolute top-0.5 left-0.5 size-5 rounded-chip bg-paper transition-transform motion-reduce:transition-none',
              on && 'translate-x-4',
            )}
          />
        </span>
      </button>
      <p id="availability-note" className="mt-1 text-sm text-ink-2">
        {on
          ? 'Matching can alert you for requests near your help zones and near where you are.'
          : "Turn this on when you can go and help. You'll be asked to allow notifications and your location."}
      </p>
      {update.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {update.error.message}
        </p>
      )}

      {on && (
        <ul className="mt-3 flex flex-col gap-2 border-t border-rule pt-3 text-sm text-ink">
          <li>
            <NotificationStatus
              support={support}
              permission={permission}
              thisDevice={thisDevice}
              devices={me.push_devices}
              busy={busy}
              onAdd={() => void addThisDevice()}
            />
            {pushError && (
              <p role="alert" className="mt-1">
                {pushError}
              </p>
            )}
          </li>
          <li>
            <PositionStatus where={where} onRetry={shareWhere} />
          </li>
        </ul>
      )}
    </div>
  )
}

function NotificationStatus({
  support,
  permission,
  thisDevice,
  devices,
  busy,
  onAdd,
}: {
  support: ReturnType<typeof pushSupport>
  permission: NotificationPermission
  thisDevice: boolean | null
  devices: number
  busy: boolean
  onAdd: () => void
}) {
  const none = devices === 0 && <p className="mt-1">No device takes your alerts yet, so matching skips you.</p>
  if (support === 'needs-home-screen') {
    return (
      <div>
        <p>On iPhone, alerts reach only the Home Screen app:</p>
        <ol className="mt-1 list-decimal pl-5 text-ink-2">
          <li>Tap the Share button in Safari.</li>
          <li>Choose Add to Home Screen.</li>
          <li>Open Faz3a from the Home Screen and turn on "I can help now" there.</li>
        </ol>
        {none}
      </div>
    )
  }
  if (support === 'unsupported') {
    return (
      <div>
        <p>This browser can't show notifications. Use another browser or your phone.</p>
        {none}
      </div>
    )
  }
  if (permission === 'denied') {
    return (
      <div>
        <p>Notifications are blocked for this site. Allow them in the browser's site settings, then try again.</p>
        {none}
      </div>
    )
  }
  if (thisDevice) {
    return (
      <p>
        Alerts come to this device as notifications. Devices that get your alerts:{' '}
        <span className="tabular-nums">{formatCount(devices)}</span>.
      </p>
    )
  }
  return (
    <div>
      <p>This device doesn't get notifications yet.</p>
      <button type="button" onClick={onAdd} disabled={busy} className={`${SECONDARY} mt-2`}>
        Get alerts on this device
      </button>
      {none}
    </div>
  )
}

function PositionStatus({ where, onRetry }: { where: Where; onRetry: () => void }) {
  switch (where.state) {
    case 'finding':
      return <p>Finding where you are</p>
    case 'shared':
      return <p>Matching knows roughly where you are for the next 2 hours. No one else ever sees it.</p>
    case 'denied':
      return <p>Location is blocked for this site, so only your help zones count.</p>
    case 'failed':
      return (
        <p>
          Your location couldn't be read, so only your help zones count.{' '}
          <button type="button" onClick={onRetry} className={QUIET}>
            Try again
          </button>
        </p>
      )
    case 'unknown':
      return (
        <p>
          While this page is open, matching also uses where you are.{' '}
          <button type="button" onClick={onRetry} className={QUIET}>
            Share my location
          </button>
        </p>
      )
  }
}

function Inbox() {
  const navigate = useNavigate()
  const alerts = useMyAlerts(true)
  const accept = useAccept()
  const decline = useDecline()
  const error = accept.error ?? decline.error
  const list = alerts.data?.alerts ?? []
  const active = alerts.data?.active ?? []

  return (
    <>
      <Section
        title="Alerts"
        aside={list.length > 0 && <span className="text-sm text-ink-2 tabular-nums">{formatCount(list.length)}</span>}
      >
        {alerts.isPending ? (
          <p className="text-sm text-ink-2">Loading your alerts</p>
        ) : alerts.error ? (
          <p role="alert" className="text-sm text-ink">
            {alerts.error.message}
          </p>
        ) : list.length === 0 ? (
          <p className="text-sm text-ink-2">No alerts right now. They arrive here and as notifications.</p>
        ) : (
          <ul className="flex flex-col">
            {list.map((alert) => (
              <AlertRow
                key={alert.alert_id}
                alert={alert}
                busy={
                  (accept.isPending && accept.variables === alert.request.id) ||
                  (decline.isPending && decline.variables === alert.request.id)
                }
                onAccept={() => {
                  decline.reset()
                  accept.mutate(alert.request.id, { onSuccess: (request) => navigate(`/r/${request.id}`) })
                }}
                onDecline={() => {
                  accept.reset()
                  decline.mutate(alert.request.id)
                }}
              />
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-ink">
            {error.message}
          </p>
        )}
      </Section>
      {active.length > 0 && (
        <Section title="Requests you accepted">
          <ul className="flex flex-col gap-2">
            {active.map((request) => (
              <li key={request.id}>
                <Link to={`/r/${request.id}`} className={QUIET}>
                  {request.title}
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

function AlertRow({
  alert,
  busy,
  onAccept,
  onDecline,
}: {
  alert: AlertForHelper
  busy: boolean
  onAccept: () => void
  onDecline: () => void
}) {
  const { request } = alert
  const where = [CATEGORY_LABEL[request.category], request.area_label].filter(Boolean).join(', ')
  return (
    <li className="flex gap-3 border-b border-rule py-3 first:pt-0 last:border-b-0">
      <PinGlyph
        category={request.category}
        need={request.need}
        urgency={request.urgency}
        official={request.is_official}
        className="mt-0.5 h-8 w-7 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <Link to={`/r/${request.id}`} className="text-base text-ink underline-offset-2 hover:underline">
          {request.title}
        </Link>
        <p className="text-sm text-ink-2">
          {where}
          {alert.distance_km !== null && `, ${formatAbout(alert.distance_km)} from you`}
        </p>
        <p className="text-sm text-ink-2">
          Wave {alert.wave}, sent at <span className="tabular-nums">{formatClock(alert.sent_at)}</span>
        </p>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={onAccept} disabled={busy} className={PRIMARY}>
            Accept
          </button>
          <button type="button" onClick={onDecline} disabled={busy} className={SECONDARY}>
            Not now
          </button>
        </div>
      </div>
    </li>
  )
}

function Skills({ me }: { me: Me }) {
  const meta = useMeta()
  const update = useUpdateHelper()
  const [skills, setSkills] = useState<Skill[]>(me.helper.skills)

  const toggle = (skill: Skill) => {
    const next = skills.includes(skill) ? skills.filter((entry) => entry !== skill) : [...skills, skill]
    setSkills(next)
    update.mutate({ skills: next })
  }

  return (
    <Section title="Skills">
      <p className="text-sm text-ink-2">Matching favours helpers whose skills fit the need.</p>
      {meta.data && (
        <div className="mt-2 flex flex-wrap gap-2">
          {meta.data.skills.map((skill) => (
            <label
              key={skill.id}
              className="inline-flex cursor-pointer items-center rounded-chip border border-rule bg-paper px-3 py-1.5 text-sm text-ink hover:border-ink-2 has-checked:border-harbor has-checked:bg-harbor/5 has-checked:text-harbor has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-harbor"
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={skills.includes(skill.id)}
                onChange={() => toggle(skill.id)}
              />
              {skill.label}
            </label>
          ))}
        </div>
      )}
      {update.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {update.error.message}
        </p>
      )}
    </Section>
  )
}

function RadiusSlider({ label, value, onChange }: { label: string; value: number; onChange: (metres: number) => void }) {
  const id = useId()
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-sm text-ink-2">
          {label}
        </label>
        <span className="text-sm text-ink tabular-nums">{formatKm(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={RADIUS_MIN_M}
        max={RADIUS_MAX_M}
        step={RADIUS_STEP_M}
        value={value}
        aria-valuetext={formatKm(value)}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1 w-full accent-harbor"
      />
    </div>
  )
}

function Reach({ me }: { me: Me }) {
  const update = useUpdateHelper()
  const saved = me.helper.default_radius_m
  const [radius, setRadius] = useState(Math.min(saved, RADIUS_MAX_M))
  const { mutate } = update

  useEffect(() => {
    if (radius === saved) return
    const timer = window.setTimeout(() => mutate({ default_radius_m: radius }), SAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [radius, saved, mutate])

  return (
    <Section title="From where you are">
      <RadiusSlider label="You'd go up to" value={radius} onChange={setRadius} />
      {update.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {update.error.message}
        </p>
      )}
    </Section>
  )
}

type Draft = { label: string; radius_m: number; point: LonLat | null }

function Zones({ me }: { me: Me }) {
  const { aim, setZones, pick } = useMapControls()
  const update = useUpdateZones()
  const saved = me.helper.zones
  const [draft, setDraft] = useState<Draft | null>(null)
  const placing = draft !== null
  const labelId = useId()

  useEffect(() => {
    const shapes: ZoneShape[] = saved.map((zone) => ({ ...zone, draft: false }))
    if (draft?.point) shapes.push({ ...draft.point, radius_m: draft.radius_m, draft: true })
    setZones(shapes)
  }, [saved, draft, setZones])
  useEffect(() => () => setZones([]), [setZones])

  useEffect(() => {
    if (!placing) return
    pick((point) => setDraft((current) => current && { ...current, point }))
    return () => pick(null)
  }, [placing, pick])

  const start = () => setDraft({ label: `Zone ${saved.length + 1}`, radius_m: 3000, point: null })
  const label = draft?.label.trim() ?? ''

  const save = () => {
    if (!draft?.point || !label) return
    update.mutate([...saved, { label, lon: draft.point.lon, lat: draft.point.lat, radius_m: draft.radius_m }], {
      onSuccess: () => setDraft(null),
    })
  }

  return (
    <Section
      title="Help zones"
      aside={
        <span className="text-sm text-ink-2 tabular-nums">
          {saved.length} of {MAX_ZONES}
        </span>
      }
    >
      <p className="text-sm text-ink-2">
        Places you can help around, such as home or work. Only you see them.
      </p>
      {saved.length > 0 && (
        <ul className="mt-2 flex flex-col">
          {saved.map((zone, index) => (
            <li
              key={`${zone.label}-${zone.lon}-${zone.lat}`}
              className="flex items-center justify-between gap-4 border-b border-rule py-2 last:border-b-0"
            >
              <span className="text-base text-ink">
                {zone.label}
                <span className="ml-2 text-sm text-ink-2 tabular-nums">{formatKm(zone.radius_m)} around</span>
              </span>
              <button
                type="button"
                disabled={update.isPending}
                onClick={() => update.mutate(saved.filter((_, at) => at !== index))}
                className={QUIET}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {draft ? (
        <div className="mt-3 flex flex-col gap-4 rounded-control border border-rule p-4">
          <p className="text-sm text-ink">
            {draft.point ? 'Click the map again to move it.' : 'Click the map where you can help.'}{' '}
            <button
              type="button"
              className={QUIET}
              disabled={!aim}
              onClick={() => aim && setDraft({ ...draft, point: aim })}
            >
              Use the map centre
            </button>
          </p>
          <div>
            <label htmlFor={labelId} className="block text-sm text-ink-2">
              Name
            </label>
            <input
              id={labelId}
              value={draft.label}
              maxLength={40}
              onChange={(event) => setDraft({ ...draft, label: event.target.value })}
              className={`${FIELD} mt-1`}
            />
          </div>
          <RadiusSlider
            label="Radius"
            value={draft.radius_m}
            onChange={(radius_m) => setDraft({ ...draft, radius_m })}
          />
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={!draft.point || !label || update.isPending} className={PRIMARY}>
              {update.isPending ? 'Saving' : 'Save zone'}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={SECONDARY}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        saved.length < MAX_ZONES && (
          <button type="button" onClick={start} className={`${SECONDARY} mt-3`}>
            Set help zone
          </button>
        )
      )}
      {update.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {update.error.message}
        </p>
      )}
    </Section>
  )
}
