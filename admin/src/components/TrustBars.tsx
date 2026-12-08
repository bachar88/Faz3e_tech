import { cx } from '../lib/cx'

const LEVELS = [1, 2, 3, 4, 5] as const

export function TrustBars({ level, className }: { level: number; className?: string }) {
  return (
    <span role="img" aria-label={`Trust level ${level} of 5`} className={cx('inline-flex items-end gap-0.5', className)}>
      {LEVELS.map((bar) => (
        <span
          key={bar}
          aria-hidden="true"
          className={cx('w-[3px] rounded-[1px]', bar <= level ? 'bg-ink' : 'bg-rule')}
          style={{ height: `${4 + bar * 2}px` }}
        />
      ))}
    </span>
  )
}
