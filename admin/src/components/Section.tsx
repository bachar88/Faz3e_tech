import { type ReactNode, useId } from 'react'

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <div className="flex items-baseline justify-between gap-4">
        <h3 id={id} className="text-base font-semibold text-ink">
          {title}
        </h3>
        {aside}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  )
}
