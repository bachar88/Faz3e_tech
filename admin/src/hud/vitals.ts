import { type Metric, onCLS, onINP, onLCP } from 'web-vitals'
import { create } from 'zustand'

export type Vitals = { lcp: number | null; inp: number | null; cls: number | null }

export const useVitals = create<Vitals>(() => ({ lcp: null, inp: null, cls: null }))

let started = false

export function startVitals(): void {
  if (started) return
  started = true
  const keep = (key: keyof Vitals) => (metric: Metric) => useVitals.setState({ [key]: metric.value })
  onLCP(keep('lcp'), { reportAllChanges: true })
  onINP(keep('inp'), { reportAllChanges: true })
  onCLS(keep('cls'), { reportAllChanges: true })
}
