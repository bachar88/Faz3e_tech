import type { Meta } from '../api/requests'
import { cx } from '../lib/cx'

export function EmergencyNumbers({ numbers, className }: { numbers: Meta['emergency_numbers']; className?: string }) {
  if (numbers.length === 0) return null
  return (
    <aside aria-label="Emergency numbers" className={cx('rounded-control border border-ink px-4 py-3', className)}>
      <p className="text-sm text-ink">If a life is at risk, call first.</p>
      <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
        {numbers.map((entry) => (
          <li key={entry.number}>
            <a href={`tel:${entry.number}`} className="flex min-h-6 items-center justify-between gap-2 rounded-control text-sm text-ink hover:underline">
              <span className="text-ink-2">{entry.name}</span>
              <span className="font-semibold">{entry.number}</span>
            </a>
          </li>
        ))}
      </ul>
    </aside>
  )
}
