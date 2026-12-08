import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'

import { useMe } from '../api/auth'
import { type Message, useMessages, useSendMessage } from '../api/chat'
import { useAccept, useDecline, useMyAlerts, useWithdraw } from '../api/helper'
import { type ReportCreate, useReport } from '../api/orgs'
import {
  type Meta,
  needLabel,
  type RequestPrivate,
  type RequestPublic,
  useCancelRequest,
  useConfirm,
  useMeta,
  useMyRequests,
  useRate,
  useRenewRequest,
  useRequest,
} from '../api/requests'
import { EmergencyNumbers } from '../components/EmergencyNumbers'
import { LifecycleSteps } from '../components/LifecycleTrack'
import { MapSheet } from '../components/MapSheet'
import { PinGlyph } from '../components/PinGlyph'
import { SignInPrompt } from '../components/SignInPrompt'
import { TrustBars } from '../components/TrustBars'
import { CATEGORY_LABEL } from '../lib/catalog'
import { cx } from '../lib/cx'
import { formatClock, formatSpan } from '../lib/format'
import { isAuthor, isLive } from '../lib/requests'
import { FIELD, PRIMARY, QUIET, SECONDARY } from '../lib/ui'
import { useWatchRequest } from '../realtime/live'
import { useMapControls } from './mapControls'
import { useNow } from '../lib/useNow'

type AssignedHelper = RequestPrivate['helpers'][number]
const COMMENT_MAX = 280

const STATUS_TEXT: Record<RequestPublic['status'], string> = {
  open: 'Open: waiting for a helper',
  accepted: 'Taken: a helper is on the way',
  confirmed: 'Confirmed: they got help',
  cancelled: 'Cancelled by the person who posted it',
  expired: 'Expired',
}

export default function RequestSheet() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const request = useRequest(id)
  const meta = useMeta()

  if (request.isPending) {
    return (
      <MapSheet title="Loading request" onClose={close}>
        <p className="text-base text-ink-2">Fetching it from the API.</p>
      </MapSheet>
    )
  }
  if (request.error) {
    return (
      <MapSheet title="Request not found" onClose={close}>
        <p className="text-base text-ink-2">{request.error.message}</p>
      </MapSheet>
    )
  }

  const data = request.data
  return (
    <MapSheet
      onClose={close}
      title={data.title}
      eyebrow={`${CATEGORY_LABEL[data.category]}, ${needLabel(meta.data, data)}`}
      leading={
        <PinGlyph
          category={data.category}
          need={data.need}
          urgency={data.urgency}
          taken={data.status === 'accepted'}
          official={data.is_official}
          className="-mt-1 h-12 w-10 shrink-0"
        />
      }
    >
      <RequestDetails request={data} meta={meta.data} />
      <PhoneLifecycle />
    </MapSheet>
  )
}

function PhoneLifecycle() {
  const { lifecycle } = useMapControls()
  return <LifecycleSteps timings={lifecycle} className="mt-8 md:hidden" />
}

function RequestDetails({ request, meta }: { request: RequestPublic; meta: Meta | undefined }) {
  const me = useMe()
  const now = useNow()
  const live = isLive(request)
  const signedIn = Boolean(me.data)
  const mine = isAuthor(request, me.data?.nickname)
  const alerts = useMyAlerts(signedIn)
  const myRequests = useMyRequests(mine)
  const asAuthor = mine ? myRequests.data?.find((entry) => entry.id === request.id) : undefined
  const asHelper = mine ? undefined : alerts.data?.active.find((entry) => entry.id === request.id)
  const alerted = alerts.data?.alerts.some((alert) => alert.request.id === request.id) ?? false
  useWatchRequest(mine || asHelper || me.data?.is_admin ? request.id : null)
  const chatting = asHelper ?? (asAuthor && asAuthor.helpers.length > 0 ? asAuthor : undefined)
  const urgency = meta?.urgency.find((entry) => entry.level === request.urgency)
  const posted = now - Date.parse(request.created_at)
  const expires = Date.parse(request.expires_at) - now

  return (
    <div className="flex flex-col gap-5">
      {request.description && <p className="text-base whitespace-pre-line text-ink">{request.description}</p>}

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-base">
        <Detail label="Status">{STATUS_TEXT[request.status]}</Detail>
        <Detail label="Urgency">{urgency?.description.replace(/\.$/, '') ?? request.urgency}</Detail>
        <Detail label="Area">
          {request.area_label ?? (
            <span className="text-ink-2">{request.radius_m > 0 ? 'Naming the rough area' : 'Naming the area'}</span>
          )}
          {request.radius_m > 0 && <span className="text-ink-2">, within {request.radius_m} m</span>}
        </Detail>
        <Detail label="Posted by">
          <span className="inline-flex items-center gap-2">
            {request.is_official && request.org_name ? request.org_name : request.author.nickname}
            {mine && <span className="text-ink-2">(you)</span>}
            <TrustBars level={request.author.trust_level} />
          </span>
          {request.is_official && <VerifiedNote />}
        </Detail>
        <Detail label="Posted">{formatSpan(posted)} ago</Detail>
        {live && (
          <Detail label="Pin expires">
            {expires > 0 ? `in ${formatSpan(expires)}, at ${formatClock(request.expires_at)}` : 'now'}
          </Detail>
        )}
        {request.distance_km !== null && <Detail label="Distance">About {request.distance_km} km from you</Detail>}
        {request.capacity > 1 && (
          <Detail label="Helpers">
            {request.accepted_count} of {request.capacity}
          </Detail>
        )}
        {request.blood_groups && request.blood_groups.length > 0 && (
          <Detail label="Blood groups">{request.blood_groups.join(', ')}</Detail>
        )}
      </dl>

      {request.category === 'medical' && meta && <EmergencyNumbers numbers={meta.emergency_numbers} />}

      {asHelper && live && <HelperActions request={asHelper} nickname={me.data?.nickname ?? ''} />}
      {!mine &&
        !asHelper &&
        live &&
        (signedIn ? (
          <HelpOffer request={request} alerted={alerted} />
        ) : (
          request.status === 'open' && me.isFetched && <SignInPrompt reason="Sign in to accept this request." />
        ))}
      {asAuthor && asAuthor.helpers.length > 0 && <AuthorHelpers request={asAuthor} />}
      {chatting && <Chat request={chatting} nickname={me.data?.nickname ?? ''} />}
      {mine && live && <AuthorActions request={request} />}
      {signedIn && !mine && <ReportRequest request={request} />}
    </div>
  )
}

const REASONS: { value: ReportCreate['reason']; label: string }[] = [
  { value: 'scam', label: 'A scam, such as asking for money' },
  { value: 'fake', label: 'Not a real need' },
  { value: 'abuse', label: 'Abusive or offensive' },
  { value: 'dangerous', label: 'Puts someone in danger' },
  { value: 'other', label: 'Something else' },
]
const DETAILS_MAX = 500

function ReportRequest({ request }: { request: RequestPublic }) {
  const report = useReport()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState<ReportCreate['reason'] | null>(null)
  const [details, setDetails] = useState('')
  const name = useId()

  if (report.isSuccess) {
    return (
      <p role="status" className="border-t border-rule pt-4 text-sm text-ink">
        Thanks. An admin will look at this request.
      </p>
    )
  }
  if (!open) {
    return (
      <div className="border-t border-rule pt-4">
        <button type="button" className={QUIET} onClick={() => setOpen(true)}>
          Report this request
        </button>
      </div>
    )
  }
  const send = () => {
    if (!reason) return
    report.mutate({ target_type: 'request', target_id: request.id, reason, details: details.trim() || null })
  }
  return (
    <fieldset className="border-t border-rule pt-4">
      <legend className="sr-only">Report this request</legend>
      <p className="text-base font-semibold text-ink">What's wrong with it?</p>
      <div className="mt-2 flex flex-col gap-1">
        {REASONS.map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-base text-ink">
            <input
              type="radio"
              name={name}
              checked={reason === option.value}
              onChange={() => setReason(option.value)}
              className="accent-harbor"
            />
            {option.label}
          </label>
        ))}
      </div>
      <label htmlFor={`${name}-details`} className="mt-3 block text-sm text-ink-2">
        Details (optional)
      </label>
      <textarea
        id={`${name}-details`}
        rows={2}
        maxLength={DETAILS_MAX}
        value={details}
        onChange={(event) => setDetails(event.target.value)}
        className={`${FIELD} mt-1 resize-y`}
      />
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" className={PRIMARY} disabled={!reason || report.isPending} onClick={send}>
          {report.isPending ? 'Sending' : 'Send report'}
        </button>
        <button type="button" className={SECONDARY} onClick={() => setOpen(false)}>
          Not now
        </button>
      </div>
      {report.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {report.error.message}
        </p>
      )}
    </fieldset>
  )
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-sm leading-[1.5rem] text-ink-2">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </>
  )
}

function VerifiedNote() {
  return (
    <span className="mt-1 flex items-center gap-1.5 text-sm text-harbor">
      <svg aria-hidden="true" viewBox="-8 -8 16 16" className="size-3.5">
        <circle r="7" fill="currentColor" />
        <path d="M-3,0.2 L-0.9,2.3 L3.1,-2" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      Verified organization
    </span>
  )
}

function AuthorActions({ request }: { request: RequestPublic }) {
  const renew = useRenewRequest(request.id)
  const cancel = useCancelRequest(request.id)
  const [confirming, setConfirming] = useState(false)
  const error = renew.error ?? cancel.error

  return (
    <section aria-label="Your request" className="border-t border-rule pt-4">
      <p className="text-sm text-ink-2">
        {request.is_official
          ? "An official request is shown at your organization's address, for everyone to see."
          : 'The ink dot on the map is your exact spot. Only you and the helper who accepts see it; everyone else sees the rough area.'}
      </p>
      {confirming ? (
        <div className="mt-4">
          <p className="text-base text-ink">Cancel this request? Its pin leaves the map and nobody else is alerted.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className={PRIMARY} disabled={cancel.isPending} onClick={() => cancel.mutate()}>
              {cancel.isPending ? 'Cancelling' : 'Yes, cancel request'}
            </button>
            <button type="button" className={SECONDARY} onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-3">
          {request.status === 'open' && (
            <button
              type="button"
              className={SECONDARY}
              disabled={renew.isPending}
              onClick={() => {
                cancel.reset()
                renew.mutate()
              }}
            >
              {renew.isPending ? 'Renewing' : 'Renew pin'}
            </button>
          )}
          <button
            type="button"
            className={SECONDARY}
            onClick={() => {
              renew.reset()
              setConfirming(true)
            }}
          >
            Cancel request
          </button>
        </div>
      )}
      <div aria-live="polite" className="mt-2 text-sm">
        {error ? (
          <p className="text-ink">{error.message}</p>
        ) : (
          renew.isSuccess && (
            <p className="text-ink-2">Renewed. The pin now stays until {formatClock(renew.data.expires_at)}.</p>
          )
        )}
      </div>
    </section>
  )
}

function HelpOffer({ request, alerted }: { request: RequestPublic; alerted: boolean }) {
  const accept = useAccept()
  const decline = useDecline()
  const declined = decline.isSuccess && !alerted
  const error = accept.error ?? decline.error
  const places = request.capacity - request.accepted_count

  if (request.status !== 'open') {
    return error ? (
      <p role="alert" className="border-t border-rule pt-4 text-base text-ink">
        {error.message}
      </p>
    ) : null
  }

  return (
    <section aria-label="Help with this request" className="border-t border-rule pt-4">
      <p className="text-sm text-ink-2">
        {request.is_official
          ? `Accepting takes one of the ${places} places left and shows you the exact address.`
          : `Accepting tells ${request.author.nickname} you're coming and shows you the exact spot. Only you get it.`}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          className={PRIMARY}
          disabled={accept.isPending}
          onClick={() => {
            decline.reset()
            accept.mutate(request.id)
          }}
        >
          {accept.isPending ? 'Accepting' : 'Accept'}
        </button>
        {alerted && (
          <button
            type="button"
            className={SECONDARY}
            disabled={decline.isPending}
            onClick={() => {
              accept.reset()
              decline.mutate(request.id)
            }}
          >
            Not now
          </button>
        )}
      </div>
      <div aria-live="polite" className="mt-2 text-sm">
        {error ? (
          <p className="text-ink">{error.message}</p>
        ) : (
          declined && <p className="text-ink-2">Noted. The request stays on the map if you change your mind.</p>
        )}
      </div>
    </section>
  )
}

function HelperActions({ request, nickname }: { request: RequestPrivate; nickname: string }) {
  const withdraw = useWithdraw()
  const [confirming, setConfirming] = useState(false)
  const mine = request.helpers.find((helper) => helper.nickname.toLowerCase() === nickname.toLowerCase())
  const acceptedAt = mine ? formatClock(mine.accepted_at) : null

  return (
    <section aria-label="You're helping" className="border-t border-rule pt-4">
      <h3 className="text-base font-medium text-ink">You're helping</h3>
      <p className="mt-1 text-sm text-ink-2">
        {acceptedAt && <>You accepted at <span className="tabular-nums">{acceptedAt}</span>. </>}
        The pin on the map now stands on the exact spot. {request.author.nickname} has been told you're coming.
      </p>
      {request.navigation ? (
        <div className="mt-4 flex flex-wrap gap-3">
          <a href={request.navigation.google_maps} target="_blank" rel="noopener noreferrer" className={PRIMARY}>
            Open in Google Maps
          </a>
          <a href={request.navigation.waze} target="_blank" rel="noopener noreferrer" className={SECONDARY}>
            Open in Waze
          </a>
        </div>
      ) : (
        <p className="mt-3 text-sm text-ink-2">The exact spot is no longer kept for this request.</p>
      )}
      {confirming ? (
        <div className="mt-5">
          <p className="text-base text-ink">
            Withdraw? {request.author.nickname} is told you can't come, and other helpers nearby are alerted.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className={PRIMARY}
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate(request.id)}
            >
              {withdraw.isPending ? 'Withdrawing' : 'Yes, withdraw'}
            </button>
            <button type="button" className={SECONDARY} onClick={() => setConfirming(false)}>
              Keep helping
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={cx(SECONDARY, 'mt-5')} onClick={() => setConfirming(true)}>
          I can't come
        </button>
      )}
      {withdraw.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {withdraw.error.message}
        </p>
      )}
    </section>
  )
}

function AuthorHelpers({ request }: { request: RequestPrivate }) {
  const confirm = useConfirm(request.id)
  const names = request.helpers.map((helper) => helper.nickname).join(' and ')

  return (
    <section aria-label="Helpers" className="border-t border-rule pt-4">
      <h3 className="text-base font-medium text-ink">{request.helpers.length === 1 ? 'Your helper' : 'Your helpers'}</h3>
      <ul className="mt-2 flex flex-col">
        {request.helpers.map((helper) => (
          <HelperRow key={helper.nickname} helper={helper} />
        ))}
      </ul>

      {request.status === 'accepted' && (
        <div className="mt-4">
          <p className="text-sm text-ink-2">
            Once the help has arrived, confirm it. It closes the request and raises {names}'s trust level.
          </p>
          <button
            type="button"
            className={cx(PRIMARY, 'mt-3')}
            disabled={confirm.isPending}
            onClick={() => confirm.mutate(undefined)}
          >
            {confirm.isPending ? 'Confirming' : 'I got help'}
          </button>
          {confirm.error && (
            <p role="alert" className="mt-2 text-sm text-ink">
              {confirm.error.message}
            </p>
          )}
        </div>
      )}

      {request.status === 'confirmed' &&
        request.helpers
          .filter((helper) => helper.confirmed_at !== null && helper.stars === null)
          .map((helper) => <RateHelper key={helper.nickname} requestId={request.id} nickname={helper.nickname} />)}
    </section>
  )
}

function HelperRow({ helper }: { helper: AssignedHelper }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 border-b border-rule py-2 last:border-b-0">
      <span className="inline-flex items-center gap-2 text-base text-ink">
        {helper.nickname}
        <TrustBars level={helper.trust_level} />
      </span>
      <span className="text-sm text-ink-2">
        {helper.confirmed_at ? (
          <>
            Confirmed at <span className="tabular-nums">{formatClock(helper.confirmed_at)}</span>
          </>
        ) : (
          <>
            Accepted at <span className="tabular-nums">{formatClock(helper.accepted_at)}</span>
          </>
        )}
        {helper.stars !== null && `, you gave ${helper.stars} of 5 stars`}
      </span>
    </li>
  )
}

function RateHelper({ requestId, nickname }: { requestId: string; nickname: string }) {
  const rate = useRate(requestId)
  const [stars, setStars] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const commentId = useId()

  return (
    <form
      className="mt-5 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (stars === null) return
        rate.mutate({ helper: nickname, stars, comment: comment.trim() || null })
      }}
    >
      <StarPicker label={`How was ${nickname}'s help?`} value={stars} onChange={setStars} />
      <div>
        <label htmlFor={commentId} className="text-sm text-ink-2">
          A word of thanks (optional)
        </label>
        <textarea
          id={commentId}
          value={comment}
          maxLength={COMMENT_MAX}
          rows={2}
          onChange={(event) => setComment(event.target.value)}
          className={cx(FIELD, 'mt-1 resize-none')}
        />
      </div>
      <div>
        <button type="submit" className={PRIMARY} disabled={stars === null || rate.isPending}>
          {rate.isPending ? 'Sending' : `Rate ${nickname}`}
        </button>
      </div>
      {rate.error && (
        <p role="alert" className="text-sm text-ink">
          {rate.error.message}
        </p>
      )}
    </form>
  )
}

const STAR_PATH = 'M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z'

function StarPicker({ label, value, onChange }: { label: string; value: number | null; onChange: (stars: number) => void }) {
  const name = useId()
  return (
    <fieldset>
      <legend className="text-base text-ink">{label}</legend>
      <div className="mt-1 flex gap-1">
        {[1, 2, 3, 4, 5].map((count) => (
          <label
            key={count}
            className="cursor-pointer rounded-control p-1 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-harbor"
          >
            <input
              type="radio"
              name={name}
              value={count}
              checked={value === count}
              onChange={() => onChange(count)}
              className="sr-only"
            />
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-7">
              <path
                d={STAR_PATH}
                strokeLinejoin="round"
                strokeWidth="1.6"
                className={value !== null && count <= value ? 'fill-ink stroke-ink' : 'fill-none stroke-ink-2'}
              />
            </svg>
            <span className="sr-only">{count === 1 ? '1 star' : `${count} stars`}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function names(list: string[]): string {
  return list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

function Chat({ request, nickname }: { request: RequestPrivate; nickname: string }) {
  const messages = useMessages(request.id, true)
  const send = useSendMessage(request.id)
  const [draft, setDraft] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const inputId = useId()
  const live = isLive(request)
  const count = messages.data?.length ?? 0
  const others = [request.author.nickname, ...request.helpers.map((helper) => helper.nickname)].filter(
    (name) => name.toLowerCase() !== nickname.toLowerCase(),
  )

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [count])

  const submit = () => {
    const body = draft.trim()
    if (!body || send.isPending) return
    send.mutate(body, { onSuccess: () => setDraft('') })
  }

  return (
    <section aria-label="Chat" className="border-t border-rule pt-4">
      <h3 className="text-base font-medium text-ink">Chat</h3>
      <p className="mt-1 text-sm text-ink-2">
        Only {names(others)} and you read this. There's no need to share a phone number.
      </p>
      {messages.isPending ? (
        <p className="mt-3 text-sm text-ink-2">Loading messages</p>
      ) : messages.error ? (
        <p role="alert" className="mt-3 text-sm text-ink">
          {messages.error.message}
        </p>
      ) : count === 0 ? (
        <p className="mt-3 text-sm text-ink-2">No messages yet.</p>
      ) : (
        <ol
          ref={list}
          role="log"
          aria-label="Messages"
          className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto overscroll-contain"
        >
          {messages.data.map((message) => (
            <MessageRow key={message.id} message={message} />
          ))}
        </ol>
      )}
      {live ? (
        <form
          className="mt-3 flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label htmlFor={inputId} className="sr-only">
            Message
          </label>
          <textarea
            id={inputId}
            rows={1}
            maxLength={1000}
            value={draft}
            placeholder="Write a message"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                submit()
              }
            }}
            className={cx(FIELD, 'min-h-11 resize-none')}
          />
          <button type="submit" className={PRIMARY} disabled={!draft.trim() || send.isPending}>
            Send
          </button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-ink-2">This request is closed, so its chat is read-only.</p>
      )}
      {send.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {send.error.message}
        </p>
      )}
    </section>
  )
}

function MessageRow({ message }: { message: Message }) {
  return (
    <li className={cx('rounded-control px-3 py-2', message.mine ? 'bg-limewash' : 'border border-rule')}>
      <p className="text-sm text-ink-2">
        <span className="text-ink">{message.mine ? 'You' : message.sender}</span> at{' '}
        <span className="tabular-nums">{formatClock(message.created_at)}</span>
      </p>
      <p className="text-base break-words whitespace-pre-line text-ink">{message.body}</p>
    </li>
  )
}
