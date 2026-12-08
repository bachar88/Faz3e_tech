import { useCallback, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { useMe } from '../api/auth'
import {
  type OrgAdmin,
  type ReportAdmin,
  useAdminOrgs,
  useAdminReports,
  useBan,
  useResolveReport,
  useReviewOrg,
} from '../api/orgs'
import { MapSheet } from '../components/MapSheet'
import { Section } from '../components/Section'
import { SignInPrompt } from '../components/SignInPrompt'
import { formatSpan } from '../lib/format'
import { ORG_KIND_LABEL } from '../lib/orgs'
import { useNow } from '../lib/useNow'
import { PRIMARY, QUIET, SECONDARY } from '../lib/ui'

const REASON_LABEL: Record<ReportAdmin['reason'], string> = {
  scam: 'Scam',
  abuse: 'Abuse',
  fake: 'Fake',
  dangerous: 'Dangerous',
  other: 'Other',
}

export default function ReviewSheet() {
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const me = useMe()
  const admin = me.data?.is_admin === true

  return (
    <MapSheet title="Review" onClose={close}>
      {me.isPending ? (
        <p className="text-base text-ink-2">Checking who you are</p>
      ) : !me.data ? (
        <SignInPrompt reason="Sign in as an admin to review organizations and reports." />
      ) : !admin ? (
        <p className="text-base text-ink">Only admins review organizations and reports.</p>
      ) : (
        <div className="flex flex-col gap-8">
          <Orgs />
          <Reports />
        </div>
      )}
    </MapSheet>
  )
}

function ago(now: number, iso: string): string {
  return `${formatSpan(now - new Date(iso).getTime())} ago`
}

function Orgs() {
  const orgs = useAdminOrgs(true)
  const review = useReviewOrg()
  const now = useNow(60_000)
  const waiting = orgs.data?.filter((org) => org.status === 'pending') ?? []
  const reviewed = orgs.data?.filter((org) => org.status !== 'pending') ?? []

  return (
    <Section title="Organizations" aside={<span className="text-sm text-ink-2 tabular-nums">{waiting.length} waiting</span>}>
      {orgs.isPending ? (
        <p className="text-base text-ink-2">Loading</p>
      ) : orgs.error ? (
        <p role="alert" className="text-base text-ink">
          {orgs.error.message}
        </p>
      ) : waiting.length === 0 ? (
        <p className="text-base text-ink-2">No organization is waiting.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {waiting.map((org) => (
            <li key={org.id} className="py-3 first:pt-0">
              <OrgDetails org={org} now={now} />
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  disabled={review.isPending}
                  onClick={() => review.mutate({ id: org.id, verdict: 'verify' })}
                  className={PRIMARY}
                >
                  Verify
                </button>
                <button
                  type="button"
                  disabled={review.isPending}
                  onClick={() => review.mutate({ id: org.id, verdict: 'reject' })}
                  className={SECONDARY}
                >
                  Reject
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {review.error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {review.error.message}
        </p>
      )}
      {reviewed.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-ink-2">Reviewed ({reviewed.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {reviewed.map((org) => (
              <li key={org.id} className="flex justify-between gap-4 text-sm">
                <span className="text-ink">{org.name}</span>
                <span className={org.verified ? 'text-harbor' : 'text-ink-2'}>
                  {org.verified ? 'Verified' : 'Rejected'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  )
}

function OrgDetails({ org, now }: { org: OrgAdmin; now: number }) {
  return (
    <>
      <p className="text-base text-ink">{org.name}</p>
      <p className="text-sm text-ink-2">
        {ORG_KIND_LABEL[org.kind]} in {org.city}, registered by {org.owner} {ago(now, org.created_at)}.
      </p>
      <p className="text-sm text-ink">
        <a href={`mailto:${org.contact_email}`} className="text-harbor underline underline-offset-2">
          {org.contact_email}
        </a>
        {org.website && (
          <>
            {', '}
            <a
              href={org.website}
              target="_blank"
              rel="noreferrer noopener"
              className="text-harbor underline underline-offset-2"
            >
              {org.website.replace(/^https?:\/\//, '')}
            </a>
          </>
        )}
      </p>
    </>
  )
}

function Reports() {
  const reports = useAdminReports(true)
  const now = useNow(60_000)
  const open = reports.data?.filter((report) => report.status === 'open') ?? []
  const resolved = reports.data?.filter((report) => report.status !== 'open') ?? []

  return (
    <Section title="Reports" aside={<span className="text-sm text-ink-2 tabular-nums">{open.length} open</span>}>
      {reports.isPending ? (
        <p className="text-base text-ink-2">Loading</p>
      ) : reports.error ? (
        <p role="alert" className="text-base text-ink">
          {reports.error.message}
        </p>
      ) : open.length === 0 ? (
        <p className="text-base text-ink-2">No open reports.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {open.map((report) => (
            <OpenReport key={report.id} report={report} now={now} />
          ))}
        </ul>
      )}
      {resolved.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-ink-2">Resolved ({resolved.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {resolved.map((report) => (
              <li key={report.id} className="flex justify-between gap-4 text-sm">
                <span className="text-ink">
                  {REASON_LABEL[report.reason]}: <Target report={report} />
                </span>
                <span className="text-ink-2">{report.status === 'upheld' ? 'Upheld' : 'Dismissed'}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Section>
  )
}

function Target({ report }: { report: ReportAdmin }) {
  if (report.target_type === 'request')
    return (
      <Link to={`/r/${report.target_id}`} className="text-harbor underline underline-offset-2">
        a request by {report.subject ?? 'someone'}
      </Link>
    )
  if (report.target_type === 'user') return <>the user {report.target_id}</>
  return <>a message from {report.subject ?? 'someone'}</>
}

function OpenReport({ report, now }: { report: ReportAdmin; now: number }) {
  const resolve = useResolveReport()
  const ban = useBan()
  const [confirming, setConfirming] = useState(false)
  const [banned, setBanned] = useState(false)
  const subject = report.subject
  const busy = resolve.isPending || ban.isPending
  const error = resolve.error ?? ban.error

  return (
    <li className="py-3 first:pt-0">
      <p className="text-base text-ink">
        {REASON_LABEL[report.reason]}: <Target report={report} />
      </p>
      <p className="text-sm text-ink-2">
        Reported by {report.reporter} {ago(now, report.created_at)}.
      </p>
      {report.message !== null && (
        <blockquote className="mt-1 border-l-2 border-rule pl-3 text-sm text-ink">{report.message}</blockquote>
      )}
      {report.details && <p className="mt-1 text-sm text-ink">“{report.details}”</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => resolve.mutate({ id: report.id, status: 'upheld' })}
          className={PRIMARY}
        >
          Uphold
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => resolve.mutate({ id: report.id, status: 'dismissed' })}
          className={SECONDARY}
        >
          Dismiss
        </button>
        {subject &&
          (banned ? (
            <span role="status" className="text-sm text-ink">
              {subject} is banned.
            </span>
          ) : confirming ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => ban.mutate(subject, { onSuccess: () => setBanned(true) })}
                className={SECONDARY}
              >
                Yes, ban {subject}
              </button>
              <button type="button" onClick={() => setConfirming(false)} className={QUIET}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} className={QUIET}>
              Ban {subject}
            </button>
          ))}
      </div>
      {confirming && !banned && (
        <p className="mt-1 text-xs text-ink-2">
          Their live requests are cancelled and the places they hold are given up. They can still read the map.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-1 text-sm text-ink">
          {error.message}
        </p>
      )}
    </li>
  )
}
