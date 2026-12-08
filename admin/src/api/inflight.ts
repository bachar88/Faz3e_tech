import type { Middleware } from 'openapi-fetch'

let inFlight = 0
const listeners = new Set<() => void>()
const open = new Set<string>()

function change(by: number): void {
  inFlight = Math.max(0, inFlight + by)
  for (const listener of listeners) listener()
}

export function subscribeInFlight(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getInFlight(): number {
  return inFlight
}

function finish(id: string): void {
  if (open.delete(id)) change(-1)
}

export const countInFlight: Middleware = {
  onRequest({ id }) {
    open.add(id)
    change(1)
  },
  onResponse({ id }) {
    finish(id)
  },
  onError({ id }) {
    finish(id)
  },
}

export async function tracked<T>(work: Promise<T>): Promise<T> {
  change(1)
  try {
    return await work
  } finally {
    change(-1)
  }
}
