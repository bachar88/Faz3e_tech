import type { ReactNode } from 'react'

import { useMe } from '../api/auth'
import { PERSONAS_ENABLED } from '../auth/personas'

export function Page({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-8 md:py-8">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h1 className="text-xl font-semibold text-ink">{title}</h1>
          {aside}
        </div>
        <div className="mt-6 flex flex-col gap-10">{children}</div>
      </div>
    </div>
  )
}

export function PageSection({
  title,
  aside,
  children,
}: {
  title: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b border-rule pb-2">
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
        {aside}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  )
}

export function AdminOnly({ what, children }: { what: string; children: ReactNode }) {
  const me = useMe()
  if (me.isPending) return <p className="text-base text-ink-2">Checking who you are</p>
  if (me.data?.is_admin) return children
  return (
    <p className="max-w-xl text-base text-ink-2">
      {what} come from the API's admin routes, so only admins see them.{' '}
      {PERSONAS_ENABLED ? 'Switch to “Admin” in the persona menu.' : 'Sign in with an admin account.'}
    </p>
  )
}
