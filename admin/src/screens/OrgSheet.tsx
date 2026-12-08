import { type FormEvent, type ReactNode, useCallback, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { useMe } from '../api/auth'
import { type OrgCreate, type OrgMine, useRegisterOrg } from '../api/orgs'
import { MapSheet } from '../components/MapSheet'
import { Section } from '../components/Section'
import { SignInPrompt } from '../components/SignInPrompt'
import { ORG_KIND_LABEL, type OrgKind } from '../lib/orgs'
import { FIELD, PRIMARY, QUIET } from '../lib/ui'

type Kind = OrgKind

const STATUS_TEXT: Record<OrgMine['status'], string> = {
  pending: 'Waiting for an admin to verify it.',
  verified: 'Verified. Post official requests from "Post request".',
  rejected: 'An admin turned it down. It can’t post official requests.',
}

export default function OrgSheet() {
  const navigate = useNavigate()
  const close = useCallback(() => navigate('/'), [navigate])
  const me = useMe()

  return (
    <MapSheet title="Your organization" onClose={close}>
      {me.isPending ? (
        <p className="text-base text-ink-2">Checking who you are</p>
      ) : me.data ? (
        <div className="flex flex-col gap-8">
          {me.data.orgs.length > 0 && (
            <Section title="Registered">
              <ul className="divide-y divide-rule">
                {me.data.orgs.map((org) => (
                  <li key={org.id} className="py-2 first:pt-0">
                    <p className="text-base text-ink">
                      {org.name}
                      {org.verified && <span className="ml-2 text-sm text-harbor">Verified</span>}
                    </p>
                    <p className="text-sm text-ink-2">
                      {ORG_KIND_LABEL[org.kind]} in {org.city}. {STATUS_TEXT[org.status]}
                    </p>
                  </li>
                ))}
              </ul>
              {me.data.orgs.some((org) => org.verified) && (
                <Link to="/post" className={`${QUIET} mt-2 inline-block`}>
                  Post an official request
                </Link>
              )}
            </Section>
          )}
          <Section title="Register an organization">
            <RegisterForm />
          </Section>
        </div>
      ) : (
        <SignInPrompt reason="Sign in to register your organization." />
      )}
    </MapSheet>
  )
}

function RegisterForm() {
  const register = useRegisterOrg()
  const id = useId()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<Kind>('hospital')
  const [city, setCity] = useState('')
  const [email, setEmail] = useState('')
  const [website, setWebsite] = useState('')
  const [sent, setSent] = useState<string | null>(null)

  const ready = name.trim().length >= 2 && city.trim().length >= 2 && email.includes('@') && !register.isPending

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    const body: OrgCreate = {
      name: name.trim(),
      kind,
      city: city.trim(),
      contact_email: email.trim(),
      website: website.trim() || null,
    }
    register.mutate(body, {
      onSuccess: (org) => {
        setSent(org.name)
        setName('')
        setCity('')
        setEmail('')
        setWebsite('')
      },
    })
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <p className="text-base text-ink-2">
        Hospitals and associations post official requests, such as a call for blood donors, at their public address.
        An admin checks each organization first.
      </p>
      <Field id={`${id}-name`} label="Name">
        <input id={`${id}-name`} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} className={FIELD} />
      </Field>
      <Field id={`${id}-kind`} label="Kind">
        <select id={`${id}-kind`} value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={FIELD}>
          {Object.entries(ORG_KIND_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field id={`${id}-city`} label="City">
        <input id={`${id}-city`} value={city} maxLength={80} onChange={(e) => setCity(e.target.value)} className={FIELD} />
      </Field>
      <Field id={`${id}-email`} label="Contact email" hint="Only admins see it, to check the organization.">
        <input
          id={`${id}-email`}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-describedby={`${id}-email-hint`}
          className={FIELD}
        />
      </Field>
      <Field id={`${id}-web`} label="Website (optional)">
        <input
          id={`${id}-web`}
          type="url"
          inputMode="url"
          placeholder="https://"
          value={website}
          maxLength={200}
          onChange={(e) => setWebsite(e.target.value)}
          className={FIELD}
        />
      </Field>
      <div>
        <button type="submit" disabled={!ready} className={`${PRIMARY} w-full`}>
          {register.isPending ? 'Registering' : 'Register organization'}
        </button>
        {register.error ? (
          <p role="alert" className="mt-2 text-sm text-ink">
            {register.error.message}
          </p>
        ) : (
          sent && (
            <p role="status" className="mt-2 text-sm text-ink">
              {sent} is registered. An admin will verify it.
            </p>
          )
        )}
      </div>
    </form>
  )
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-ink-2">
        {label}
      </label>
      <div className="mt-1">{children}</div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-2">
          {hint}
        </p>
      )}
    </div>
  )
}
