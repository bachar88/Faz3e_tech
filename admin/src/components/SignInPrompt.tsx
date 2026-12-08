import { Link } from 'react-router'

import { PERSONAS_ENABLED } from '../auth/personas'
import { PRIMARY } from '../lib/ui'

export function SignInPrompt({ reason }: { reason: string }) {
  return (
    <div>
      <p className="text-base text-ink-2">{reason} Others only ever see your nickname.</p>
      <Link to="/signin" className={`${PRIMARY} mt-4 inline-block`}>
        Sign in
      </Link>
      {PERSONAS_ENABLED && (
        <p className="mt-3 text-sm text-ink-2">In dev, you can also pick a persona under "You" at the top right.</p>
      )}
    </div>
  )
}
