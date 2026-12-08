import { Link } from 'react-router'

export function NotFound() {
  return (
    <div className="flex flex-1 items-start justify-center p-4 md:p-12">
      <section className="w-full max-w-xl rounded-sheet border border-rule bg-paper p-8">
        <h1 className="text-xl font-semibold text-ink">This screen doesn't exist</h1>
        <p className="mt-3 text-base text-ink-2">
          Check the address, or{' '}
          <Link to="/" className="text-harbor underline underline-offset-2">
            go back to the map
          </Link>
          .
        </p>
      </section>
    </div>
  )
}
