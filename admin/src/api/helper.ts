import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, type Schemas, unwrap } from './client'
import { locationKey, PINS, type RequestPrivate, type RequestPublic, requestKey } from './requests'

export type Zone = Schemas['Zone']
export type AlertForHelper = Schemas['AlertForHelper']
type HelperPatch = Schemas['HelperPatch']
type MyAlerts = Schemas['MyAlerts']

const ME = ['me'] as const
export const MY_ALERTS = ['my-alerts'] as const

export function useUpdateHelper() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: HelperPatch) => unwrap(await api.PUT('/me/helper', { body })),
    onSuccess: (me) => queryClient.setQueryData(ME, me),
  })
}

export function useUpdateZones() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (zones: Zone[]) => unwrap(await api.PUT('/me/zones', { body: { zones } })),
    onSuccess: (me) => queryClient.setQueryData(ME, me),
  })
}

export function useMyAlerts(enabled: boolean) {
  return useQuery({
    queryKey: MY_ALERTS,
    queryFn: async ({ signal }) => unwrap(await api.GET('/me/alerts', { signal })),
    enabled,
    refetchInterval: 20_000,
  })
}

export function useDecline() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (requestId: string) =>
      unwrap(await api.POST('/requests/{request_id}/decline', { params: { path: { request_id: requestId } } })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: MY_ALERTS }),
  })
}

export function useAccept() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (requestId: string): Promise<RequestPrivate> =>
      unwrap(await api.POST('/requests/{request_id}/accept', { params: { path: { request_id: requestId } } })),
    onSuccess: (request) => {
      queryClient.setQueryData<MyAlerts>(MY_ALERTS, (old) =>
        old
          ? {
              alerts: old.alerts.filter((alert) => alert.request.id !== request.id),
              active: [request, ...old.active.filter((entry) => entry.id !== request.id)],
            }
          : old,
      )
      if (request.exact && request.navigation) {
        queryClient.setQueryData(locationKey(request.id), { exact: request.exact, navigation: request.navigation })
      }
      queryClient.setQueryData<RequestPublic>(requestKey(request.id), request)
    },
    onSettled: (_data, _error, requestId) => {
      void queryClient.invalidateQueries({ queryKey: MY_ALERTS })
      void queryClient.invalidateQueries({ queryKey: requestKey(requestId) })
      void queryClient.invalidateQueries({ queryKey: PINS })
    },
  })
}

export function useWithdraw() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (requestId: string) =>
      unwrap(await api.POST('/requests/{request_id}/withdraw', { params: { path: { request_id: requestId } } })),
    onSuccess: (_data, requestId) => {
      queryClient.setQueryData<MyAlerts>(MY_ALERTS, (old) =>
        old ? { ...old, active: old.active.filter((entry) => entry.id !== requestId) } : old,
      )
      queryClient.removeQueries({ queryKey: locationKey(requestId) })
    },
    onSettled: (_data, _error, requestId) => {
      void queryClient.invalidateQueries({ queryKey: MY_ALERTS })
      void queryClient.invalidateQueries({ queryKey: requestKey(requestId) })
      void queryClient.invalidateQueries({ queryKey: PINS })
    },
  })
}

export async function reportPosition(lon: number, lat: number): Promise<void> {
  unwrap(await api.PUT('/me/position', { body: { lon, lat } }))
}
