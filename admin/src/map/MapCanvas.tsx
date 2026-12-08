import 'maplibre-gl/dist/maplibre-gl.css'

import type { FeatureCollection } from 'geojson'
import {
  type ExpressionSpecification,
  type GeoJSONSource,
  type LayerSpecification,
  Map as MapLibreMap,
  setWorkerUrl,
  type StyleSpecification,
  type SymbolLayerSpecification,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useEffectEvent, useRef, useState } from 'react'

import type { BBox, PinCollection } from '../api/queries'
import { CATEGORIES, CATEGORY_SHADES, NEED_ICON } from '../lib/catalog'
import { color } from '../lib/tokens'
import { useSocketEvent } from '../realtime/socket'
import type { Inset, LonLat, ZoneShape } from '../screens/mapControls'
import { ARRIVAL_SOURCE, Arrival, type ArrivalPin } from './arrival'
import { circleRing } from './geo'
import { drawPin, parsePinImageId, PIN_ICON_OFFSET } from './pinImages'
import { RIPPLE_SOURCE, Ripples, SIM_HELPER_SOURCE, SIM_LINE_SOURCE } from './ripples'

setWorkerUrl(workerUrl)

const STYLE_URL = import.meta.env.VITE_MAP_STYLE_URL ?? 'https://tiles.openfreemap.org/styles/positron'
const TUNIS: [number, number] = [10.1815, 36.8065]
const PIXEL_RATIO = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

const categoryHue = [
  'match',
  ['get', 'category'],
  ...CATEGORIES.flatMap((category) => [category, CATEGORY_SHADES[category][1]]),
  color.ink,
] as unknown as ExpressionSpecification

const needIcon = [
  'match',
  ['get', 'need'],
  ...Object.entries(NEED_ICON).flat(),
  'bag',
] as unknown as ExpressionSpecification

const pinImage: ExpressionSpecification = [
  'concat',
  'pin:',
  needIcon,
  ':',
  ['get', 'category'],
  ':',
  ['to-string', ['get', 'urgency']],
  ':',
  ['case', ['==', ['get', 'status'], 'accepted'], 'taken', 'open'],
  ':',
  ['case', ['get', 'is_official'], 'official', 'plain'],
]

const AREA_LAYERS = ['faz3a-areas-fill', 'faz3a-areas-line']
const areaLayers: LayerSpecification[] = [
  {
    id: 'faz3a-areas-fill',
    type: 'fill',
    source: 'faz3a-areas',
    minzoom: 11,
    paint: { 'fill-color': categoryHue, 'fill-opacity': 0.1 },
  },
  {
    id: 'faz3a-areas-line',
    type: 'line',
    source: 'faz3a-areas',
    minzoom: 11,
    paint: { 'line-color': categoryHue, 'line-width': 1.5, 'line-dasharray': [2, 2] },
  },
]

const arrivalAreaLayers: LayerSpecification[] = [
  {
    id: 'faz3a-arrival-fill',
    type: 'fill',
    source: ARRIVAL_SOURCE,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': categoryHue, 'fill-opacity': 0.1 },
  },
  {
    id: 'faz3a-arrival-line',
    type: 'line',
    source: ARRIVAL_SOURCE,
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'line-color': categoryHue, 'line-width': 1.5, 'line-dasharray': [2, 2] },
  },
]

const NONE = ''
const pinLayout: SymbolLayerSpecification['layout'] = {
  'icon-image': pinImage,
  'icon-anchor': 'bottom',
  'icon-offset': PIN_ICON_OFFSET,
  'icon-allow-overlap': true,
  'icon-ignore-placement': false,
  'symbol-sort-key': ['get', 'urgency'],
}

const pinLayer: LayerSpecification = {
  id: 'faz3a-pins',
  type: 'symbol',
  source: 'faz3a-pins',
  filter: ['!=', ['get', 'id'], NONE],
  layout: pinLayout,
}

const selectedPinLayer: LayerSpecification = {
  id: 'faz3a-pin-selected',
  type: 'symbol',
  source: 'faz3a-pins',
  filter: ['==', ['get', 'id'], NONE],
  layout: { ...pinLayout, 'icon-size': 1.25 },
}

const arrivalPinLayer: LayerSpecification = {
  id: 'faz3a-arrival-pin',
  type: 'symbol',
  source: ARRIVAL_SOURCE,
  filter: ['==', ['geometry-type'], 'Point'],
  layout: { ...pinLayout, 'icon-size': 1.25 },
}

const exactLayer: LayerSpecification = {
  id: 'faz3a-exact',
  type: 'circle',
  source: 'faz3a-exact',
  paint: {
    'circle-radius': 4.5,
    'circle-color': color.ink,
    'circle-stroke-color': color.paper,
    'circle-stroke-width': 2,
  },
}
const PIN_LAYERS = ['faz3a-pins', 'faz3a-pin-selected', 'faz3a-arrival-pin']

const zoneLayers: LayerSpecification[] = [
  {
    id: 'faz3a-zones-fill',
    type: 'fill',
    source: 'faz3a-zones',
    filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': color.harbor, 'fill-opacity': 0.06 },
  },
  {
    id: 'faz3a-zones-line',
    type: 'line',
    source: 'faz3a-zones',
    filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'draft'], false]],
    paint: { 'line-color': color.harbor, 'line-width': 1.5, 'line-dasharray': [3, 2] },
  },
  {
    id: 'faz3a-zones-draft',
    type: 'line',
    source: 'faz3a-zones',
    filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['==', ['get', 'draft'], true]],
    paint: { 'line-color': color.harbor, 'line-width': 2 },
  },
  {
    id: 'faz3a-zones-centre',
    type: 'circle',
    source: 'faz3a-zones',
    filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 3.5, 'circle-color': color.harbor, 'circle-stroke-color': color.paper, 'circle-stroke-width': 1.5 },
  },
]

const rippleLayers: LayerSpecification[] = [
  {
    id: 'faz3a-ripple-fill',
    type: 'fill',
    source: RIPPLE_SOURCE,
    filter: ['==', ['get', 'current'], true],
    paint: { 'fill-color': ['get', 'hue'], 'fill-opacity': ['*', 0.06, ['get', 'opacity']] },
  },
  {
    id: 'faz3a-ripple-past',
    type: 'line',
    source: RIPPLE_SOURCE,
    filter: ['==', ['get', 'current'], false],
    paint: {
      'line-color': ['get', 'hue'],
      'line-width': 2,
      'line-opacity': ['*', 0.25, ['get', 'opacity']],
      'line-dasharray': [2, 2],
    },
  },
  {
    id: 'faz3a-ripple-ring',
    type: 'line',
    source: RIPPLE_SOURCE,
    filter: ['==', ['get', 'current'], true],
    paint: { 'line-color': ['get', 'hue'], 'line-width': 2, 'line-opacity': ['get', 'opacity'] },
  },
  {
    id: 'faz3a-sim-lines',
    type: 'line',
    source: SIM_LINE_SOURCE,
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': color.ink, 'line-width': 2, 'line-opacity': ['get', 'opacity'] },
  },
  {
    id: 'faz3a-sim-helpers',
    type: 'circle',
    source: SIM_HELPER_SOURCE,
    paint: {
      'circle-radius': ['*', 3.5, ['get', 'scale']],
      'circle-color': color.ink,
      'circle-stroke-color': color.paper,
      'circle-stroke-width': 1,
      'circle-opacity': ['get', 'opacity'],
      'circle-stroke-opacity': ['get', 'opacity'],
    },
  },
]

const placeName: ExpressionSpecification = ['coalesce', ['get', 'name:fr'], ['get', 'name']]

const DROPPED_LAYERS = new Set(['highway-shield-us-interstate', 'road_shield_us'])

function withoutNullRefLength(layer: LayerSpecification): LayerSpecification {
  if (!('filter' in layer) || !layer.filter) return layer
  const json = JSON.stringify(layer.filter)
  const getRefLength = JSON.stringify(['get', 'ref_length'])
  if (!json.includes(getRefLength)) return layer
  const patched = json.replaceAll(getRefLength, JSON.stringify(['coalesce', ['get', 'ref_length'], 99]))
  return { ...layer, filter: JSON.parse(patched) } as LayerSpecification
}

function chartRoom(_previous: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification {
  const kept = next.layers.filter((layer) => !DROPPED_LAYERS.has(layer.id)).map(withoutNullRefLength)
  const layers = kept.map((layer): LayerSpecification => {
    if (layer.type === 'background') return { ...layer, paint: { ...layer.paint, 'background-color': color.limewash } }
    if (layer.id === 'water' && layer.type === 'fill') return { ...layer, paint: { ...layer.paint, 'fill-color': color.water } }
    if (layer.id === 'road_area_pier' && layer.type === 'fill') return { ...layer, paint: { ...layer.paint, 'fill-color': color.limewash } }
    const textField = layer.type === 'symbol' ? layer.layout?.['text-field'] : undefined
    if (layer.type === 'symbol' && JSON.stringify(textField ?? '').includes('name:')) {
      return { ...layer, layout: { ...layer.layout, 'text-field': placeName } }
    }
    return layer
  })
  const firstLabel = layers.findIndex((layer) => layer.type === 'symbol')
  const at = firstLabel === -1 ? layers.length : firstLabel
  return {
    ...next,
    sources: {
      ...next.sources,
      'faz3a-areas': { type: 'geojson', data: EMPTY },
      'faz3a-pins': { type: 'geojson', data: EMPTY, promoteId: 'id' },
      'faz3a-exact': { type: 'geojson', data: EMPTY },
      'faz3a-zones': { type: 'geojson', data: EMPTY },
      [ARRIVAL_SOURCE]: { type: 'geojson', data: EMPTY },
      [RIPPLE_SOURCE]: { type: 'geojson', data: EMPTY },
      [SIM_HELPER_SOURCE]: { type: 'geojson', data: EMPTY },
      [SIM_LINE_SOURCE]: { type: 'geojson', data: EMPTY },
    },
    layers: [
      ...layers.slice(0, at),
      ...areaLayers,
      ...arrivalAreaLayers,
      ...zoneLayers,
      ...layers.slice(at),
      ...rippleLayers,
      pinLayer,
      selectedPinLayer,
      arrivalPinLayer,
      exactLayer,
    ],
  }
}

function roughAreas(pins: PinCollection): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: pins.features
      .filter((feature) => feature.properties.radius_m > 0)
      .map((feature) => ({
        type: 'Feature',
        properties: { id: feature.properties.id, category: feature.properties.category },
        geometry: {
          type: 'Polygon',
          coordinates: [circleRing(feature.properties.lon, feature.properties.lat, feature.properties.radius_m)],
        },
      })),
  }
}

function zoneShapes(zones: ZoneShape[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: zones.flatMap((zone) => [
      {
        type: 'Feature' as const,
        properties: { draft: zone.draft },
        geometry: { type: 'Polygon' as const, coordinates: [circleRing(zone.lon, zone.lat, zone.radius_m)] },
      },
      {
        type: 'Feature' as const,
        properties: { draft: zone.draft },
        geometry: { type: 'Point' as const, coordinates: [zone.lon, zone.lat] },
      },
    ]),
  }
}

function viewOf(map: MapLibreMap): BBox {
  const bounds = map.getBounds()
  return [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]
}

function visibleCentre(map: MapLibreMap, inset: Inset): [number, number] {
  const box = map.getContainer()
  return [inset.left + (box.clientWidth - inset.left) / 2, (box.clientHeight - inset.bottom) / 2]
}

function aimOf(map: MapLibreMap, inset: Inset): LonLat {
  const { lng, lat } = map.unproject(visibleCentre(map, inset))
  return { lon: lng, lat }
}

function pointCollection(point: LonLat | null): FeatureCollection {
  if (!point) return EMPTY
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [point.lon, point.lat] } }],
  }
}

export type Focus = { role: 'author' | 'helper'; exact: LonLat; pin: ArrivalPin }

export type CanvasControls = {
  moveTo: (point: LonLat, zoom?: number) => void
  reveal: (point: LonLat) => void
}

export default function MapCanvas({
  pins,
  selectedId,
  focus,
  zones,
  picking,
  inset,
  onView,
  onAim,
  onPinClick,
  onPick,
  onReady,
}: {
  pins: PinCollection | undefined
  selectedId: string | null
  focus: Focus | null
  zones: ZoneShape[]
  picking: boolean
  inset: Inset
  onView: (bbox: BBox) => void
  onAim: (aim: LonLat) => void
  onPinClick: (id: string) => void
  onPick: (point: LonLat) => void
  onReady: (controls: CanvasControls) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const ripples = useRef<Ripples | null>(null)
  const arrival = useRef<Arrival | null>(null)
  const [loaded, setLoaded] = useState(false)

  const moved = useEffectEvent((map: MapLibreMap) => {
    onView(viewOf(map))
    onAim(aimOf(map, inset))
  })
  const aimed = useEffectEvent((map: MapLibreMap) => onAim(aimOf(map, inset)))
  const clicked = useEffectEvent((id: string) => {
    if (!picking) onPinClick(id)
  })
  const mapClicked = useEffectEvent((point: LonLat) => {
    if (picking) onPick(point)
  })
  const isPicking = useEffectEvent(() => picking)
  const currentInset = useEffectEvent(() => inset)
  const ready = useEffectEvent((controls: CanvasControls) => onReady(controls))

  useEffect(() => {
    if (!container.current) return
    const map = new MapLibreMap({
      container: container.current,
      center: TUNIS,
      zoom: 11,
      minZoom: 5,
      maxPitch: 0,
      dragRotate: false,
      fadeDuration: 0,
      pixelRatio: PIXEL_RATIO,
      attributionControl: false,
    })
    map.touchZoomRotate.disableRotation()
    map.setStyle(STYLE_URL, { transformStyle: chartRoom })
    map.setMissingStyleImageResolver((id) => {
      const variant = parsePinImageId(id)
      if (variant && !map.hasImage(id)) map.addImage(id, drawPin(variant, PIXEL_RATIO), { pixelRatio: PIXEL_RATIO })
    })

    const moveTo = (point: LonLat, zoom?: number) => {
      const { left, bottom } = currentInset()
      map.easeTo({ center: [point.lon, point.lat], zoom: zoom ?? map.getZoom(), offset: [left / 2, -bottom / 2] })
    }
    const reveal = (point: LonLat) => {
      const { left, bottom } = currentInset()
      const box = map.getContainer()
      const { x, y } = map.project([point.lon, point.lat])
      const hidden = x < left + 24 || x > box.clientWidth - 24 || y < 64 || y > box.clientHeight - bottom - 16
      if (hidden) moveTo(point)
    }

    map.on('load', () => {
      ripples.current = new Ripples(map)
      arrival.current = new Arrival(map)
      setLoaded(true)
      moved(map)
      ready({ moveTo, reveal })
    })
    map.on('moveend', () => moved(map))
    map.on('click', (event) => mapClicked({ lon: event.lngLat.lng, lat: event.lngLat.lat }))
    for (const layer of PIN_LAYERS) {
      map.on('click', layer, (event) => {
        const id: unknown = event.features?.[0]?.properties.id
        if (typeof id === 'string') clicked(id)
      })
      map.on('mouseenter', layer, () => {
        if (!isPicking()) map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', layer, () => {
        if (!isPicking()) map.getCanvas().style.cursor = ''
      })
    }
    mapRef.current = map
    if (import.meta.env.DEV) Object.assign(window, { __faz3aMap: map })
    return () => {
      ripples.current?.stop()
      ripples.current = null
      arrival.current?.stop()
      arrival.current = null
      mapRef.current = null
      map.remove()
    }
  }, [])

  useSocketEvent('wave.sent', (event) => ripples.current?.add(event))
  useSocketEvent('pin.removed', (event) => ripples.current?.remove(event.id))
  useSocketEvent('sim.accepted', (event) => ripples.current?.coming(event))
  useSocketEvent('pin.updated', (event) => {
    if (event.pin.status === 'accepted') ripples.current?.fade(event.pin.id)
  })

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map || !pins) return
    map.getSource<GeoJSONSource>('faz3a-pins')?.setData(pins as FeatureCollection)
    map.getSource<GeoJSONSource>('faz3a-areas')?.setData(roughAreas(pins))
  }, [loaded, pins])

  const helpingId = focus?.role === 'helper' ? focus.pin.id : NONE
  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    const selected = selectedId === helpingId ? NONE : (selectedId ?? NONE)
    map.setFilter('faz3a-pins', ['all', ['!=', ['get', 'id'], selectedId ?? NONE], ['!=', ['get', 'id'], helpingId]])
    map.setFilter('faz3a-pin-selected', ['==', ['get', 'id'], selected])
    for (const layer of AREA_LAYERS) map.setFilter(layer, ['!=', ['get', 'id'], helpingId])
  }, [loaded, selectedId, helpingId])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    map.getSource<GeoJSONSource>('faz3a-exact')?.setData(pointCollection(focus?.role === 'author' ? focus.exact : null))
    if (focus?.role === 'helper') arrival.current?.show(focus.pin, focus.exact)
    else arrival.current?.clear()
  }, [loaded, focus])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    map.getSource<GeoJSONSource>('faz3a-zones')?.setData(zoneShapes(zones))
  }, [loaded, zones])

  useEffect(() => {
    const map = mapRef.current
    if (!loaded || !map) return
    map.getCanvas().style.cursor = picking ? 'crosshair' : ''
  }, [loaded, picking])

  useEffect(() => {
    const map = mapRef.current
    if (loaded && map) aimed(map)
  }, [loaded, inset])

  return (
    <div className="absolute inset-0">
      <div ref={container} className="h-full w-full" />
    </div>
  )
}
