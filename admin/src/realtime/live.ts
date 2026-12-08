import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

import { MY_ALERTS } from '../api/helper'
import type { BBox, PinCollection, PinPublic } from '../api/queries'
import { MY_REQUESTS, PINS, type RequestPrivate, type RequestPublic, requestKey } from '../api/requests'
import type { Schemas } from '../api/client'
import { isLive } from '../lib/requests'
import { socket, useSocketEvent } from './socket'

type Feature = PinCollection['features'][number]
type MyAlerts = Schemas['MyAlerts']

function feature(pin: PinPublic): Feature {
  return { type: 'Feature', id: pin.id, geometry: { type: 'Point', coordinates: [pin.lon, pin.lat] }, properties: pin }
}

function holds([west, south, east, north]: BBox, pin: PinPublic): boolean {
  return west <= pin.lon && pin.lon <= east && south <= pin.lat && pin.lat <= north
}

function patchPins(queryClient: QueryClient, change: (features: Feature[], bbox: BBox) => Feature[]): void {
  for (const [queryKey, data] of queryClient.getQueriesData<PinCollection>({ queryKey: PINS })) {
    const bbox = queryKey[1] as BBox | undefined
    if (data && bbox) queryClient.setQueryData<PinCollection>(queryKey, { ...data, features: change(data.features, bbox) })
  }
}

function upsert(features: Feature[], bbox: BBox, pin: PinPublic): Feature[] {
  const others = features.filter((entry) => entry.id !== pin.id)
  return holds(bbox, pin) ? [feature(pin), ...others] : others
}

export function useLivePins(view: BBox | null): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (view) socket.setView(view)
  }, [view])

  useSocketEvent('pin.created', ({ pin }) => patchPins(queryClient, (features, bbox) => upsert(features, bbox, pin)))
  useSocketEvent('pin.updated', ({ pin }) => {
    patchPins(queryClient, (features, bbox) => upsert(features, bbox, pin))
    queryClient.setQueryData<RequestPublic>(requestKey(pin.id), (old) => (old ? { ...old, ...pin } : old))
  })
  useSocketEvent('pin.removed', ({ id }) => {
    patchPins(queryClient, (features) => features.filter((entry) => entry.id !== id))
    void queryClient.invalidateQueries({ queryKey: requestKey(id) })
  })

  useEffect(() => socket.onReconnect(() => void queryClient.invalidateQueries({ queryKey: PINS })), [queryClient])
}

export function useWatchRequest(id: string | null): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    socket.watch(id)
    return () => socket.watch(null)
  }, [id])

  useEffect(
    () => (id ? socket.onReconnect(() => void queryClient.invalidateQueries({ queryKey: requestKey(id) })) : undefined),
    [id, queryClient],
  )

  useSocketEvent('request.updated', ({ request }) => {
    if (request.id !== id) return
    queryClient.setQueryData<RequestPublic>(requestKey(request.id), (old) => ({
      ...request,
      distance_km: request.distance_km ?? old?.distance_km ?? null,
    }))
    if (!('my_role' in request)) return
    const mine: RequestPrivate = request
    if (mine.my_role === 'author') {
      queryClient.setQueryData<RequestPrivate[]>(MY_REQUESTS, (list) =>
        list?.map((entry) => (entry.id === mine.id ? mine : entry)),
      )
      return
    }
    queryClient.setQueryData<MyAlerts>(MY_ALERTS, (old) => {
      if (!old) return old
      if (!isLive(mine)) return { ...old, active: old.active.filter((entry) => entry.id !== mine.id) }
      const known = old.active.some((entry) => entry.id === mine.id)
      return {
        ...old,
        active: known ? old.active.map((entry) => (entry.id === mine.id ? mine : entry)) : [mine, ...old.active],
      }
    })
  })
}
