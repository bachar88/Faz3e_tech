import { useEffect, useEffectEvent, useRef, useState } from 'react'

import { loadScript } from '../lib/loadScript'

const TEST_SITEKEY = '1x00000000000000000000AA'
const SITEKEY = import.meta.env.VITE_TURNSTILE_SITEKEY || (import.meta.env.DEV ? TEST_SITEKEY : '')
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export function Turnstile({
  action,
  onToken,
  className,
}: {
  action: string
  onToken: (token: string | null) => void
  className?: string
}) {
  const slot = useRef<HTMLDivElement>(null)
  const report = useEffectEvent((token: string | null) => onToken(token))
  const [problem, setProblem] = useState<string | null>(
    SITEKEY ? null : 'The bot check needs VITE_TURNSTILE_SITEKEY in admin/.env.',
  )

  useEffect(() => {
    if (!SITEKEY) return
    let widget: string | undefined
    let cancelled = false
    loadScript(SCRIPT)
      .then(() => {
        if (cancelled || !slot.current || !window.turnstile) return
        widget = window.turnstile.render(slot.current, {
          sitekey: SITEKEY,
          action,
          theme: 'light',
          callback: (token) => report(token),
          'expired-callback': () => report(null),
          'error-callback': () => report(null),
        })
      })
      .catch(() => setProblem("The bot check didn't load. Check your connection, then reload the page."))
    return () => {
      cancelled = true
      if (widget) window.turnstile?.remove(widget)
    }
  }, [action])

  return (
    <div className={className}>
      <div ref={slot} className="min-h-[65px]" />
      {problem && (
        <p role="alert" className="text-sm text-ink">
          {problem}
        </p>
      )}
    </div>
  )
}
