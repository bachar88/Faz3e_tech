import { type FormEvent, type ReactNode, useCallback, useId, useState } from 'react'
import { useNavigate } from 'react-router'

import { useDraft } from '../api/ai'
import { useMe } from '../api/auth'
import { type OfficialRequestCreate, usePostOfficial } from '../api/orgs'
import { type Meta, usePostRequest, useMeta } from '../api/requests'
import { EmergencyNumbers } from '../components/EmergencyNumbers'
import { MapSheet } from '../components/MapSheet'
import { SignInPrompt } from '../components/SignInPrompt'
import { Turnstile } from '../components/Turnstile'
import { type Category, CATEGORY_LABEL, type Need, shade, type Urgency } from '../lib/catalog'
import { FIELD, PRIMARY, QUIET, SECONDARY } from '../lib/ui'
import { type LonLat, useMapControls } from './mapControls'

const TITLE_MIN = 3
const TITLE_MAX = 80
const TEXT_MAX = 500
const CAPACITY_MAX = 50
const SURE = 0.6

type BloodGroup = NonNullable<OfficialRequestCreate['blood_groups']>[number]
const NEUTRAL_SHADES = ['#D6DEE4', '#5A6877', '#13202B'] as const

export default function Composer() {
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const me = useMe()

  return (
    <MapSheet title="Post request" onClose={close}>
      {me.isPending ? (
        <p className="text-base text-ink-2">Checking who you are</p>
      ) : me.data ? (
        <ComposerForm />
      ) : (
        <SignInPrompt reason="Sign in to post a request." />
      )}
    </MapSheet>
  )
}

function insideBox(point: LonLat, [west, south, east, north]: Meta['tunisia_bbox']): boolean {
  return point.lon >= west && point.lon <= east && point.lat >= south && point.lat <= north
}

function ComposerForm() {
  const meta = useMeta()
  const { aim, moveTo } = useMapControls()
  const me = useMe()
  const personal = usePostRequest()
  const official = usePostOfficial()
  const navigate = useNavigate()
  const textId = useId()
  const orgs = (me.data?.orgs ?? []).filter((org) => org.verified)
  const [asOrg, setAsOrg] = useState('')
  const org = orgs.find((entry) => entry.id === asOrg)
  const post = org ? official : personal
  const [capacity, setCapacity] = useState(1)
  const [bloodGroups, setBloodGroups] = useState<BloodGroup[]>([])
  const draft = useDraft()

  const [text, setText] = useState('')
  const [category, setCategory] = useState<Category | null>(null)
  const [need, setNeed] = useState<Need | null>(null)
  const [urgency, setUrgency] = useState<Urgency | null>(null)
  const [title, setTitle] = useState('')
  const [titleEdited, setTitleEdited] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [widgetKey, setWidgetKey] = useState(0)

  if (meta.isPending) return <p className="text-base text-ink-2">Loading the catalog</p>
  if (meta.error) return <p role="alert" className="text-base text-ink">{meta.error.message}</p>
  const catalog = meta.data

  const categoryInfo = catalog.categories.find((entry) => entry.id === category)
  const needs = categoryInfo?.needs ?? []
  const inTunisia = aim !== null && insideBox(aim, catalog.tunisia_bbox)
  const titleOk = title.trim().length >= TITLE_MIN

  const missing = [
    !category && 'a category',
    !need && 'a need',
    !urgency && 'how urgent it is',
    !titleOk && 'a title of 3 characters or more',
    org && !(capacity >= 1 && capacity <= CAPACITY_MAX) && 'a number of places from 1 to 50',
    !token && 'the bot check',
  ].filter((item): item is string => Boolean(item))
  const ready = missing.length === 0 && inTunisia && !post.isPending

  const pickCategory = (next: Category) => {
    setCategory(next)
    const nextNeeds = catalog.categories.find((entry) => entry.id === next)?.needs ?? []
    if (!nextNeeds.some((entry) => entry.id === need)) {
      setNeed(null)
      if (!titleEdited) setTitle('')
    }
  }
  const pickNeed = (next: Need) => {
    setNeed(next)
    if (!titleEdited) setTitle(needs.find((entry) => entry.id === next)?.label ?? '')
  }

  const draftWithAi = () => {
    const words = text.trim()
    if (words.length < TITLE_MIN || draft.isPending) return
    draft.mutate(words, {
      onSuccess: (result) => {
        setCategory(result.category)
        setNeed(result.need)
        setUrgency(result.urgency)
        setTitle(result.title)
        setTitleEdited(true)
      },
    })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready || !category || !need || !urgency || !token || !aim) return
    const body = {
      category,
      need,
      urgency,
      title: title.trim(),
      description: text.trim() || null,
      lon: aim.lon,
      lat: aim.lat,
      turnstile_token: token,
    }
    const after = {
      onSuccess: (request: { id: string }) => navigate(`/r/${request.id}`, { replace: true }),
      onError: () => {
        setToken(null)
        setWidgetKey((key) => key + 1)
      },
    }
    if (org) {
      const groups = need === 'blood' && bloodGroups.length > 0 ? bloodGroups : null
      official.mutate({ orgId: org.id, body: { ...body, capacity, blood_groups: groups } }, after)
    } else personal.mutate(body, after)
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-6">
      {orgs.length > 0 && (
        <ChipGroup
          legend="Post as"
          options={[{ value: '', label: 'Myself' }, ...orgs.map((entry) => ({ value: entry.id, label: entry.name }))]}
          value={asOrg}
          onChange={setAsOrg}
          hint={org ? 'An official request: its pin carries the verified badge.' : undefined}
        />
      )}
      <div>
        <label htmlFor={textId} className="block text-sm text-ink-2">
          What do you need?
        </label>
        <textarea
          id={textId}
          rows={3}
          maxLength={TEXT_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-describedby={`${textId}-hint`}
          className={`${FIELD} mt-1 resize-y`}
        />
        <p id={`${textId}-hint`} className="mt-1 flex justify-between gap-4 text-xs text-ink-2">
          <span>Everyone can read this. Don't write a phone number or your exact address.</span>
          <span className="shrink-0">
            {text.length} of {TEXT_MAX}
          </span>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={draftWithAi}
            disabled={text.trim().length < TITLE_MIN || draft.isPending}
            className={SECONDARY}
          >
            {draft.isPending ? 'Drafting' : 'Draft with AI'}
          </button>
          <span role="status" className="text-sm text-ink-2">
            {draft.isSuccess &&
              (draft.data.confidence < SURE
                ? 'Drafted with AI, but it isn’t sure of the need. Check it below.'
                : 'Drafted with AI. Check each choice below.')}
          </span>
        </div>
        {draft.error && (
          <p role="alert" className="mt-2 text-sm text-ink">
            {draft.error.message}
          </p>
        )}
      </div>

      <ChipGroup
        legend="Category"
        options={catalog.categories.map((entry) => ({
          value: entry.id,
          label: CATEGORY_LABEL[entry.id],
          swatch: entry.shades[1],
        }))}
        value={category}
        onChange={pickCategory}
      />

      {categoryInfo && (
        <ChipGroup
          legend="Need"
          options={needs.map((entry) => ({ value: entry.id, label: entry.label }))}
          value={need}
          onChange={pickNeed}
        />
      )}

      <ChipGroup
        legend="How urgent"
        options={catalog.urgency.map((entry) => ({
          value: entry.level,
          label: entry.label,
          swatch: category ? shade(category, entry.level) : NEUTRAL_SHADES[entry.level - 1],
        }))}
        value={urgency}
        onChange={setUrgency}
        hint={catalog.urgency.find((entry) => entry.level === urgency)?.description}
      />

      <TitleField
        value={title}
        onChange={(next) => {
          setTitle(next)
          setTitleEdited(next.trim() !== '')
        }}
      />

      {org && <PlacesField value={capacity} onChange={setCapacity} />}
      {org && need === 'blood' && (
        <BloodGroupsField groups={catalog.blood_groups} value={bloodGroups} onChange={setBloodGroups} />
      )}

      <LocationField aim={aim} inTunisia={inTunisia} moveTo={moveTo} official={org !== undefined} />

      {category === 'medical' && <EmergencyNumbers numbers={catalog.emergency_numbers} />}

      <div>
        <Turnstile key={widgetKey} action="post_request" onToken={setToken} />
        <button type="submit" disabled={!ready} aria-describedby={`${textId}-status`} className={`${PRIMARY} mt-4 w-full`}>
          {post.isPending ? 'Posting' : 'Post request'}
        </button>
        <div id={`${textId}-status`} className="mt-2 text-sm">
          {post.error ? (
            <p role="alert" className="text-ink">
              {post.error.message}
            </p>
          ) : (
            missing.length > 0 && <p className="text-ink-2">Still needed: {missing.join(', ')}.</p>
          )}
        </div>
      </div>
    </form>
  )
}

function ChipGroup<T extends string | number>({
  legend,
  options,
  value,
  onChange,
  hint,
}: {
  legend: string
  options: { value: T; label: string; swatch?: string }[]
  value: T | null
  onChange: (value: T) => void
  hint?: ReactNode
}) {
  const name = useId()
  return (
    <fieldset>
      <legend className="text-sm text-ink-2">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => (
          <label
            key={option.value}
            className="inline-flex cursor-pointer items-center gap-2 rounded-chip border border-rule bg-paper px-3 py-1.5 text-sm text-ink hover:border-ink-2 has-checked:border-harbor has-checked:bg-harbor/5 has-checked:text-harbor has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-harbor"
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            {option.swatch && (
              <span aria-hidden="true" className="size-2.5 rounded-chip" style={{ backgroundColor: option.swatch }} />
            )}
            {option.label}
          </label>
        ))}
      </div>
      {hint && <p className="mt-1 text-xs text-ink-2">{hint}</p>}
    </fieldset>
  )
}

function PlacesField({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-ink-2">
        Places
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={CAPACITY_MAX}
        value={Number.isNaN(value) ? '' : value}
        onChange={(event) => onChange(event.target.valueAsNumber)}
        aria-describedby={`${id}-hint`}
        className={`${FIELD} mt-1 w-28 tabular-nums`}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-ink-2">
        How many people you need, up to 50. Each helper who accepts takes one place.
      </p>
    </div>
  )
}

function BloodGroupsField({
  groups,
  value,
  onChange,
}: {
  groups: readonly BloodGroup[]
  value: BloodGroup[]
  onChange: (value: BloodGroup[]) => void
}) {
  const toggle = (group: BloodGroup) =>
    onChange(value.includes(group) ? value.filter((entry) => entry !== group) : [...value, group])
  return (
    <fieldset>
      <legend className="text-sm text-ink-2">Blood groups needed</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {groups.map((group) => (
          <label
            key={group}
            className="inline-flex cursor-pointer items-center rounded-chip border border-rule bg-paper px-3 py-1.5 text-sm text-ink tabular-nums hover:border-ink-2 has-checked:border-harbor has-checked:bg-harbor/5 has-checked:text-harbor has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-harbor"
          >
            <input type="checkbox" className="sr-only" checked={value.includes(group)} onChange={() => toggle(group)} />
            {group}
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-ink-2">
        Donors check their own compatibility. Faz3a never stores anyone's blood type.
      </p>
    </fieldset>
  )
}

function TitleField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-ink-2">
        Title
      </label>
      <input
        id={id}
        value={value}
        maxLength={TITLE_MAX}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-hint`}
        className={`${FIELD} mt-1`}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-ink-2">
        Shown on the pin. Picking a need fills it in; change it as you like.
      </p>
    </div>
  )
}

type Locating = { state: 'idle' } | { state: 'finding' } | { state: 'failed'; message: string }

function LocationField({
  aim,
  inTunisia,
  moveTo,
  official,
}: {
  aim: LonLat | null
  inTunisia: boolean
  moveTo: (point: LonLat, zoom?: number) => void
  official: boolean
}) {
  const [locating, setLocating] = useState<Locating>({ state: 'idle' })

  const useMyLocation = () => {
    if (!('geolocation' in navigator)) {
      setLocating({ state: 'failed', message: "This browser can't share your location. Move the map instead." })
      return
    }
    setLocating({ state: 'finding' })
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating({ state: 'idle' })
        moveTo({ lon: coords.longitude, lat: coords.latitude }, 16)
      },
      () =>
        setLocating({
          state: 'failed',
          message: "Your location wasn't shared. Move the map so the crosshair sits on the spot.",
        }),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    )
  }

  return (
    <fieldset>
      <legend className="text-sm text-ink-2">Location</legend>
      <p className="mt-1 text-base text-ink">
        {official
          ? "An official request is shown exactly where the crosshair is, so put it on your organization's public address."
          : 'Your request goes where the crosshair is. Others see only a rough area of about 300 m around it; the exact spot goes to the helper who accepts.'}
      </p>
      <div className="mt-3 flex items-center gap-4">
        <button type="button" onClick={useMyLocation} disabled={locating.state === 'finding'} className={SECONDARY}>
          {locating.state === 'finding' ? 'Finding you' : 'Use my location'}
        </button>
        {aim && !inTunisia && (
          <button type="button" className={QUIET} onClick={() => moveTo({ lon: 10.1815, lat: 36.8065 }, 12)}>
            Back to Tunis
          </button>
        )}
      </div>
      {locating.state === 'failed' && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {locating.message}
        </p>
      )}
      {aim && !inTunisia && (
        <p role="alert" className="mt-2 text-sm text-ink">
          The crosshair is outside Tunisia. Faz3a only takes requests there: move the map.
        </p>
      )}
    </fieldset>
  )
}
