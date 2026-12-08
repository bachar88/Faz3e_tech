import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { useEmailStart, useEmailVerify, useGoogleSignIn, useMe, useSignOut } from '../api/auth'
import { Turnstile } from '../components/Turnstile'
import { loadScript } from '../lib/loadScript'
import { FIELD, PRIMARY, QUIET } from '../lib/ui'

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ''
const GOOGLE_SCRIPT = 'https://accounts.google.com/gsi/client'

export default function SignIn() {
  const me = useMe()
  const signOut = useSignOut()
  const navigate = useNavigate()
  const done = () => navigate('/')

  return (
    <div className="flex flex-1 items-start justify-center overflow-y-auto p-4 md:p-12">
      <section className="w-full max-w-md rounded-sheet border border-rule bg-paper p-6 md:p-8">
        <h1 className="text-xl font-semibold">Sign in</h1>
        {me.data ? (
          <>
            <p className="mt-3 text-base text-ink-2">
              You're signed in as <span className="text-ink">{me.data.nickname}</span>.
            </p>
            <div className="mt-6 flex items-center gap-4">
              <Link to="/" className={PRIMARY}>
                Go to the map
              </Link>
              <button type="button" className={QUIET} onClick={() => signOut.mutate()}>
                Sign out
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 text-base text-ink-2">
              Others only ever see your nickname and trust level. Faz3a never asks for a phone number.
            </p>
            <GoogleButton onSignedIn={done} />
            <div className="my-6 flex items-center gap-3 text-sm text-ink-2" role="separator">
              <span className="h-px flex-1 bg-rule" />
              or
              <span className="h-px flex-1 bg-rule" />
            </div>
            <EmailCode onSignedIn={done} />
          </>
        )}
      </section>
    </div>
  )
}

function GoogleButton({ onSignedIn }: { onSignedIn: () => void }) {
  const slot = useRef<HTMLDivElement>(null)
  const signIn = useGoogleSignIn()
  const [loadError, setLoadError] = useState<string | null>(null)
  const onCredential = useEffectEvent((credential: string) =>
    signIn.mutate(credential, { onSuccess: onSignedIn }),
  )

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return
    let cancelled = false
    loadScript(GOOGLE_SCRIPT)
      .then(() => {
        const id = window.google?.accounts.id
        if (cancelled || !id || !slot.current) return
        id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          ux_mode: 'popup',
          callback: ({ credential }) => onCredential(credential),
        })
        id.renderButton(slot.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: 320,
        })
      })
      .catch(() => setLoadError("Google's sign-in button didn't load. Check your connection, or use an email code."))
    return () => {
      cancelled = true
    }
  }, [])

  if (!GOOGLE_CLIENT_ID) {
    return (
      <p className="mt-6 rounded-control border border-rule px-4 py-3 text-sm text-ink-2">
        Google sign-in needs <span className="text-ink">VITE_GOOGLE_CLIENT_ID</span> in admin/.env. Until
        then, use an email code.
      </p>
    )
  }
  return (
    <div className="mt-6">
      <div ref={slot} className="min-h-10" />
      {signIn.isPending && <p className="mt-2 text-sm text-ink-2">Signing in</p>}
      {(signIn.error || loadError) && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {signIn.error?.message ?? loadError}
        </p>
      )}
    </div>
  )
}

function EmailCode({ onSignedIn }: { onSignedIn: () => void }) {
  const start = useEmailStart()
  const verify = useEmailVerify()
  const [email, setEmail] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [widgetKey, setWidgetKey] = useState(0)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const emailId = useId()
  const codeId = useId()

  const askForCode = (event: FormEvent) => {
    event.preventDefault()
    if (!token) return
    start.mutate(
      { email, turnstile_token: token },
      {
        onSuccess: () => {
          setSentTo(email.trim().toLowerCase())
          setCode('')
          verify.reset()
        },
        onSettled: () => {
          setToken(null)
          setWidgetKey((key) => key + 1)
        },
      },
    )
  }

  const signIn = (event: FormEvent) => {
    event.preventDefault()
    if (sentTo) verify.mutate({ email: sentTo, code }, { onSuccess: onSignedIn })
  }

  if (sentTo) {
    return (
      <form onSubmit={signIn} noValidate>
        <p className="text-base text-ink-2">
          We sent a 6-digit code to <span className="text-ink">{sentTo}</span>. It works for 10 minutes.
        </p>
        {import.meta.env.DEV && (
          <p className="mt-2 text-sm text-ink-2">In dev without Resend, the code is in the API log: make logs.</p>
        )}
        <label htmlFor={codeId} className="mt-4 block text-sm text-ink-2">
          Code
        </label>
        <input
          id={codeId}
          className={`${FIELD} mt-1 tracking-[0.2em]`}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(event) => setCode(toDigits(event.target.value).slice(0, 6))}
          aria-describedby={verify.error ? `${codeId}-error` : undefined}
          autoFocus
        />
        {verify.error && (
          <p id={`${codeId}-error`} role="alert" className="mt-2 text-sm text-ink">
            {verify.error.message}
          </p>
        )}
        <div className="mt-4 flex items-center gap-4">
          <button type="submit" className={PRIMARY} disabled={code.length !== 6 || verify.isPending}>
            Sign in
          </button>
          <button type="button" className={QUIET} onClick={() => setSentTo(null)}>
            Use another email or send a new code
          </button>
        </div>
      </form>
    )
  }

  return (
    <form onSubmit={askForCode} noValidate>
      <label htmlFor={emailId} className="block text-sm text-ink-2">
        Email
      </label>
      <input
        id={emailId}
        type="email"
        className={`${FIELD} mt-1`}
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        aria-describedby={start.error ? `${emailId}-error` : undefined}
      />
      <Turnstile key={widgetKey} action="email_start" onToken={setToken} className="mt-4" />
      {start.error && (
        <p id={`${emailId}-error`} role="alert" className="mt-2 text-sm text-ink">
          {start.error.message}
        </p>
      )}
      <button type="submit" className={`${PRIMARY} mt-4`} disabled={!email.includes('@') || !token || start.isPending}>
        Email me a code
      </button>
    </form>
  )
}

// Codes may be pasted with spaces or typed with Arabic-Indic digits: keep the six digits.
function toDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
}
