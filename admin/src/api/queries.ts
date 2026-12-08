import { keepPreviousData, QueryClient, useQuery } from '@tanstack/react-query'

import { api, unwrap } from './client'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: 1 },
  },
})

export type BBox = readonly [west: number, south: number, east: number, north: number]

export const GRAND_TUNIS: BBox = [9.9, 36.6, 10.45, 37.0]

export function clampBBox([west, south, east, north]: BBox): BBox {
  const max = 3
  const round = (value: number) => Math.round(value * 1e4) / 1e4
  const cx = (west + east) / 2
  const cy = (south + north) / 2
  const halfW = Math.min(east - west, max) / 2
  const halfH = Math.min(north - south, max) / 2
  return [round(cx - halfW), round(cy - halfH), round(cx + halfW), round(cy + halfH)]
}

async function fetchPins(bbox: BBox, signal: AbortSignal) {
  return unwrap(await api.GET('/pins', { params: { query: { bbox: bbox.join(',') } }, signal }))
}

export type PinCollection = Awaited<ReturnType<typeof fetchPins>>
export type PinPublic = PinCollection['features'][number]['properties']

export function usePins(bbox: BBox) {
  return useQuery({
    queryKey: ['pins', bbox],
    queryFn: ({ signal }) => fetchPins(bbox, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  })
}

export type Readiness = { state: 'checking' } | { state: 'ready'; dbMs: number } | { state: 'offline' }

export function useReadiness(): Readiness {
  const query = useQuery({
    queryKey: ['readyz'],
    queryFn: async ({ signal }) => {
      const { data, response } = await api.GET('/readyz', { signal })
      return response.ok && data?.ok ? data : null
    },
    refetchInterval: 15_000,
    retry: false,
  })
  if (query.isPending) return { state: 'checking' }
  if (query.data) return { state: 'ready', dbMs: query.data.db_ms ?? 0 }
  return { state: 'offline' }
}
