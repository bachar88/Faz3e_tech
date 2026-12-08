import { cx } from '../lib/cx'

export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        'font-wordmark text-xl leading-none font-semibold whitespace-nowrap text-ink',
        className,
      )}
    >
      <span lang="ar" dir="rtl">
        فزعة
      </span>{' '}
      Faz3a
    </span>
  )
}
