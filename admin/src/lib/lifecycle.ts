export const LIFECYCLE_STEPS = ['Posted', 'Pinned', 'Matched', 'Alerted', 'Accepted', 'Confirmed'] as const

const STEP_EVENTS = ['posted', 'pinned', 'wave_matched', 'alerts_sent', 'accepted', 'confirmed'] as const

export function lifecycleTimings(events: ReadonlyArray<{ kind: string; ms_since_posted: number }>): (number | null)[] {
  return STEP_EVENTS.map((kind) => events.find((event) => event.kind === kind)?.ms_since_posted ?? null)
}
