import { useOutletContext } from 'react-router'

import type { PinPublic } from '../api/queries'

export type LonLat = { lon: number; lat: number }

export type Inset = { left: number; bottom: number }
export const NO_INSET: Inset = { left: 0, bottom: 0 }

export type ZoneShape = LonLat & { radius_m: number; draft: boolean }

export type MapControls = {
  aim: LonLat | null
  setInset: (inset: Inset) => void
  moveTo: (point: LonLat, zoom?: number) => void
  setZones: (zones: ZoneShape[]) => void
  pick: (onPick: ((point: LonLat) => void) | null) => void
  pins: readonly PinPublic[]
  lifecycle: ReadonlyArray<number | null>
}

export function useMapControls(): MapControls {
  return useOutletContext<MapControls>()
}
