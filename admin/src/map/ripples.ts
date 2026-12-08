import type { Feature, FeatureCollection } from 'geojson'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'

import { CATEGORY_SHADES, type Category } from '../lib/catalog'
import { circleRing } from './geo'

export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx
  return (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 8; i++) {
      const error = sampleX(t) - x
      const slope = slopeX(t)
      if (Math.abs(error) < 1e-6 || Math.abs(slope) < 1e-6) break
      t -= error / slope
    }
    return sampleY(Math.min(1, Math.max(0, t)))
  }
}

const GROW_MS = 900
const DOT_MS = 240
const FADE_MS = 600
const LINE_MS = 400
const LINE_HOLD_MS = 2400
export const ease = cubicBezier(0.2, 0.7, 0.2, 1)
const FORGET_AFTER_MS = 15 * 60_000
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

export type WaveSent = {
  request_id: string
  category: Category
  wave: number
  radius_m: number
  center: { lon: number; lat: number }
  sim_helpers: { lon: number; lat: number }[]
}

type Ring = { wave: number; radiusM: number; startedAt: number }
type Line = { from: [number, number]; to: [number, number]; startedAt: number }

export type SimAccepted = {
  request_id: string
  helper: { lon: number; lat: number }
  center: { lon: number; lat: number }
}
type Dot = { lon: number; lat: number; startedAt: number }
type Burst = {
  lon: number
  lat: number
  hue: string
  rings: Ring[]
  dots: Dot[]
  lastAt: number
  fadingAt: number | null
}

export const RIPPLE_SOURCE = 'faz3a-ripples'
export const SIM_HELPER_SOURCE = 'faz3a-sim-helpers'
export const SIM_LINE_SOURCE = 'faz3a-sim-lines'

export class Ripples {
  private bursts = new Map<string, Burst>()
  private lines = new Map<string, Line>()
  private frame = 0
  private readonly map: MapLibreMap
  private readonly reducedMotion: MediaQueryList

  constructor(map: MapLibreMap) {
    this.map = map
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  }

  add(wave: WaveSent): void {
    const now = performance.now()
    const burst = this.bursts.get(wave.request_id) ?? {
      lon: wave.center.lon,
      lat: wave.center.lat,
      hue: CATEGORY_SHADES[wave.category][1],
      rings: [],
      dots: [],
      lastAt: now,
      fadingAt: null,
    }
    burst.rings = burst.rings.filter((ring) => ring.wave !== wave.wave)
    burst.rings.push({ wave: wave.wave, radiusM: wave.radius_m, startedAt: now })
    burst.dots.push(...wave.sim_helpers.map((point) => ({ ...point, startedAt: now })))
    burst.lastAt = now
    burst.fadingAt = null
    this.bursts.set(wave.request_id, burst)
    for (const [id, old] of this.bursts) if (now - old.lastAt > FORGET_AFTER_MS) this.bursts.delete(id)
    this.draw()
  }

  fade(requestId: string): void {
    const burst = this.bursts.get(requestId)
    if (!burst || burst.fadingAt !== null) return
    burst.fadingAt = performance.now()
    this.draw()
  }

  coming(event: SimAccepted): void {
    this.lines.set(`${event.request_id}:${event.helper.lon},${event.helper.lat}`, {
      from: [event.helper.lon, event.helper.lat],
      to: [event.center.lon, event.center.lat],
      startedAt: performance.now(),
    })
    this.draw()
  }

  remove(requestId: string): void {
    if (this.bursts.delete(requestId)) this.draw()
  }

  stop(): void {
    cancelAnimationFrame(this.frame)
  }

  private draw = (): void => {
    cancelAnimationFrame(this.frame)
    const now = performance.now()
    const still = this.reducedMotion.matches
    let moving = false
    const rings: Feature[] = []
    const dots: Feature[] = []
    for (const [id, burst] of this.bursts) {
      const opacity = burst.fadingAt === null ? 1 : still ? 0 : 1 - (now - burst.fadingAt) / FADE_MS
      if (opacity <= 0) {
        this.bursts.delete(id)
        continue
      }
      if (burst.fadingAt !== null) moving = true
      const latest = Math.max(...burst.rings.map((ring) => ring.wave))
      for (const ring of burst.rings) {
        const progress = still ? 1 : (now - ring.startedAt) / GROW_MS
        if (progress < 1) moving = true
        const radius = ring.radiusM * ease(Math.min(1, progress))
        if (radius < 1) continue
        rings.push({
          type: 'Feature',
          properties: { hue: burst.hue, current: ring.wave === latest, opacity },
          geometry: { type: 'Polygon', coordinates: [circleRing(burst.lon, burst.lat, radius)] },
        })
      }
      for (const dot of burst.dots) {
        const progress = still ? 1 : (now - dot.startedAt) / DOT_MS
        if (progress < 1) moving = true
        dots.push({
          type: 'Feature',
          properties: { scale: 0.6 + 0.4 * ease(Math.min(1, Math.max(0, progress))), opacity },
          geometry: { type: 'Point', coordinates: [dot.lon, dot.lat] },
        })
      }
    }
    const lines: Feature[] = []
    for (const [key, line] of this.lines) {
      const age = now - line.startedAt
      const opacity = still ? (age < LINE_HOLD_MS ? 1 : 0) : 1 - Math.max(0, age - LINE_HOLD_MS) / FADE_MS
      if (opacity <= 0) {
        this.lines.delete(key)
        continue
      }
      moving ||= !still || age < LINE_HOLD_MS
      const reach = still ? 1 : ease(Math.min(1, age / LINE_MS))
      const [fromLon, fromLat] = line.from
      const end = [fromLon + (line.to[0] - fromLon) * reach, fromLat + (line.to[1] - fromLat) * reach]
      lines.push({
        type: 'Feature',
        properties: { opacity },
        geometry: { type: 'LineString', coordinates: [line.from, end] },
      })
    }
    this.map.getSource<GeoJSONSource>(RIPPLE_SOURCE)?.setData({ type: 'FeatureCollection', features: rings })
    this.map.getSource<GeoJSONSource>(SIM_LINE_SOURCE)?.setData(lines.length ? { type: 'FeatureCollection', features: lines } : EMPTY)
    this.map.getSource<GeoJSONSource>(SIM_HELPER_SOURCE)?.setData(dots.length ? { type: 'FeatureCollection', features: dots } : EMPTY)
    if (moving) this.frame = requestAnimationFrame(this.draw)
  }
}
