import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { create } from 'zustand'

import { socket } from '../realtime/socket'
import { api, type Schemas, unwrap } from './client'
import { queryClient } from './queries'

export type MetricsSnapshot = Schemas['MetricsSnapshot']
export type RouteMetrics = Schemas['RouteMetrics']
export type Quantiles = Schemas['Quantiles']
export type LatencySeries = Schemas['LatencySeries']
export type Histogram = Schemas['Histogram']
export type TopQuery = Schemas['TopQuery']
export type AdminRequest = Schemas['AdminRequest']
export type Timeline = Schemas['Timeline']
export type TimelineEvent = Schemas['TimelineEvent']
export type TimelineAlert = Schemas['TimelineAlert']
export type TimelineWave = Schemas['TimelineWave']

export const METRICS = ['admin', 'metrics'] as const
const HISTORY = 60

export type HistoryKey = 'pins-p95' | 'post-to-alert' | 'alert-to-phone'

type MetricHistory = { series: Record<HistoryKey, number[]>; push: (snapshot: MetricsSnapshot) => void }

function append(values: number[], value: number | null | undefined): number[] {
  if (value === null || value === undefined) return values
  const next = [...values, value]
  return next.length > HISTORY ? next.slice(next.length - HISTORY) : next
}

export const useMetricHistory = create<MetricHistory>((set) => ({
  series: { 'pins-p95': [], 'post-to-alert': [], 'alert-to-phone': [] },
  push: (snapshot) =>
    set(({ series }) => ({
      series: {
        'pins-p95': append(series['pins-p95'], routeOf(snapshot, 'GET /pins')?.p95_ms),
        'post-to-alert': append(series['post-to-alert'], snapshot.post_to_first_alert_ms.p95),
        'alert-to-phone': append(series['alert-to-phone'], snapshot.alert_to_delivered_ms.p50),
      },
    })),
}))

export function routeOf(snapshot: MetricsSnapshot | undefined, route: string): RouteMetrics | undefined {
  return snapshot?.routes.find((entry) => entry.route === route)
}

socket.on((event) => {
  if (event.type !== 'metrics.tick') return
  queryClient.setQueryData(METRICS, event.metrics)
  useMetricHistory.getState().push(event.metrics)
})

export function useLiveMetrics(enabled: boolean) {
  useEffect(() => (enabled ? socket.wantMetrics() : undefined), [enabled])
  return useQuery({
    queryKey: METRICS,
    queryFn: async ({ signal }) => unwrap(await api.GET('/admin/metrics', { signal })),
    enabled,
    staleTime: Infinity,
  })
}

export function useLatency(route: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'latency', route],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/admin/metrics/latency', { params: { query: { route: route ?? '' } }, signal })),
    enabled: enabled && route !== null,
    refetchInterval: 5000,
  })
}

export function useHistograms(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'histograms'],
    queryFn: async ({ signal }) => unwrap(await api.GET('/admin/metrics/histograms', { signal })),
    enabled,
    refetchInterval: 5000,
  })
}

export function useTopQueries(enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'top-queries'],
    queryFn: async ({ signal }) => unwrap(await api.GET('/admin/db/top-queries', { signal })),
    enabled,
    refetchInterval: 10_000,
  })
}

export function useAdminRequests(limit: number, enabled: boolean) {
  return useQuery({
    queryKey: ['admin', 'requests', limit],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/admin/requests', { params: { query: { limit } }, signal })),
    enabled,
    refetchInterval: 3000,
  })
}

export function timelineKey(id: string | null) {
  return ['admin', 'timeline', id] as const
}

export function useTimeline(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: timelineKey(id),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/admin/requests/{request_id}/timeline', {
          params: { path: { request_id: id ?? '' } },
          signal,
        }),
      ),
    enabled: enabled && id !== null,
    refetchInterval: 2000,
  })
}
