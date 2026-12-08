import type { Feature, FeatureCollection } from 'geojson'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'

import type { PinPublic } from '../api/queries'
import type { LonLat } from '../screens/mapControls'
import { circleRing } from './geo'
import { ease } from './ripples'

export const ARRIVAL_SOURCE = 'faz3a-arrival'
const CONTRACT_MS = 400
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

export type ArrivalPin = Pick<
  PinPublic,
  'id' | 'category' | 'need' | 'urgency' | 'status' | 'is_official' | 'lon' | 'lat' | 'radius_m'
>

type Showing = { pin: ArrivalPin; exact: LonLat; startedAt: number; animate: boolean }

const lerp = (from: number, to: number, t: number) => from + (to - from) * t

export class Arrival {
  private showing: Showing | null = null
  private readonly played = new Set<string>()
  private frame = 0
  private readonly map: MapLibreMap
  private readonly reducedMotion: MediaQueryList

  constructor(map: MapLibreMap) {
    this.map = map
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  }

  show(pin: ArrivalPin, exact: LonLat): void {
    const same = this.showing?.pin.id === pin.id && sameSpot(this.showing.exact, exact)
    if (this.showing && same) {
      this.showing.pin = pin
    } else {
      const animate = !this.played.has(pin.id) && !this.reducedMotion.matches
      this.played.add(pin.id)
      this.showing = { pin, exact, startedAt: performance.now(), animate }
    }
    this.draw()
  }

  clear(): void {
    cancelAnimationFrame(this.frame)
    if (!this.showing) return
    this.showing = null
    this.source()?.setData(EMPTY)
  }

  stop(): void {
    cancelAnimationFrame(this.frame)
  }

  private source() {
    return this.map.getSource<GeoJSONSource>(ARRIVAL_SOURCE)
  }

  private draw = (): void => {
    cancelAnimationFrame(this.frame)
    const showing = this.showing
    if (!showing) return
    const { pin, exact } = showing
    const progress = showing.animate ? Math.min(1, (performance.now() - showing.startedAt) / CONTRACT_MS) : 1
    const t = ease(progress)
    const lon = lerp(pin.lon, exact.lon, t)
    const lat = lerp(pin.lat, exact.lat, t)
    const radius = pin.radius_m * (1 - t)
    const features: Feature[] = []
    if (radius >= 1) {
      features.push({
        type: 'Feature',
        properties: { category: pin.category },
        geometry: { type: 'Polygon', coordinates: [circleRing(lon, lat, radius)] },
      })
    }
    features.push({ type: 'Feature', properties: { ...pin }, geometry: { type: 'Point', coordinates: [lon, lat] } })
    this.source()?.setData({ type: 'FeatureCollection', features })
    if (progress < 1) this.frame = requestAnimationFrame(this.draw)
  }
}

function sameSpot(a: LonLat, b: LonLat): boolean {
  return a.lon === b.lon && a.lat === b.lat
}
