import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, type Schemas, unwrap } from './client'

export type RequestPublic = Schemas['RequestPublic']
export type RequestPrivate = Schemas['RequestPrivate']
export type RequestCreate = Schemas['RequestCreate']
export type RequestLocation = Schemas['RequestLocation']

export const PINS = ['pins'] as const
export const MY_REQUESTS = ['my-requests'] as const
export const requestKey = (id: string) => ['request', id] as const
export const locationKey = (id: string) => ['request-location', id] as const

async function fetchMeta(signal: AbortSignal) {
  return unwrap(await api.GET('/meta', { signal }))
}

export type Meta = Awaited<ReturnType<typeof fetchMeta>>

export function useMeta() {
  return useQuery({
    queryKey: ['meta'],
    queryFn: ({ signal }) => fetchMeta(signal),
    staleTime: 3_600_000,
  })
}

export function needLabel(meta: Meta | undefined, pin: { category: string; need: string }): string {
  const needs = meta?.categories.find((entry) => entry.id === pin.category)?.needs
  return needs?.find((entry) => entry.id === pin.need)?.label ?? pin.need
}

export function useRequest(id: string | null) {
  return useQuery({
    queryKey: requestKey(id ?? ''),
    queryFn: async ({ signal }): Promise<RequestPublic> =>
      unwrap(await api.GET('/requests/{request_id}', { params: { path: { request_id: id ?? '' } }, signal })),
    enabled: id !== null,
    refetchInterval: ({ state: { data } }) =>
      data && data.area_label === null && (data.status === 'open' || data.status === 'accepted') ? 5_000 : 60_000,
    retry: (failures, error) => failures < 1 && !('status' in error && error.status === 404),
  })
}

export function useRequestLocation(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: locationKey(id ?? ''),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/requests/{request_id}/location', { params: { path: { request_id: id ?? '' } }, signal }),
      ),
    enabled: id !== null && enabled,
    staleTime: Infinity,
    retry: false,
  })
}

export function useMyRequests(enabled: boolean) {
  return useQuery({
    queryKey: MY_REQUESTS,
    queryFn: async ({ signal }): Promise<RequestPrivate[]> => unwrap(await api.GET('/me/requests', { signal })),
    enabled,
  })
}

export function useRequestChanged() {
  const queryClient = useQueryClient()
  return (id: string, request?: RequestPrivate) => {
    if (request) {
      queryClient.setQueryData<RequestPublic>(requestKey(id), request)
      queryClient.setQueryData<RequestPrivate[]>(MY_REQUESTS, (mine) =>
        mine?.map((entry) => (entry.id === id ? request : entry)),
      )
    } else void queryClient.invalidateQueries({ queryKey: requestKey(id) })
    void queryClient.invalidateQueries({ queryKey: MY_REQUESTS })
    void queryClient.invalidateQueries({ queryKey: PINS })
  }
}

export function usePostRequest() {
  const changed = useRequestChanged()
  return useMutation({
    mutationFn: async (body: RequestCreate): Promise<RequestPrivate> => unwrap(await api.POST('/requests', { body })),
    onSuccess: (request) => changed(request.id, request),
  })
}

export function useRenewRequest(id: string) {
  const changed = useRequestChanged()
  return useMutation({
    mutationFn: async (): Promise<RequestPrivate> =>
      unwrap(await api.POST('/requests/{request_id}/renew', { params: { path: { request_id: id } } })),
    onSuccess: (request) => changed(id, request),
  })
}

export function useCancelRequest(id: string) {
  const changed = useRequestChanged()
  return useMutation({
    mutationFn: async () =>
      unwrap(await api.POST('/requests/{request_id}/cancel', { params: { path: { request_id: id } } })),
    onSuccess: () => changed(id),
  })
}

export function useConfirm(id: string) {
  const changed = useRequestChanged()
  return useMutation({
    mutationFn: async (helpers?: string[]): Promise<RequestPrivate> =>
      unwrap(
        await api.POST('/requests/{request_id}/confirm', {
          params: { path: { request_id: id } },
          body: helpers ? { helpers } : null,
        }),
      ),
    onSuccess: (request) => changed(id, request),
  })
}

export type RatingBody = Schemas['RatingBody']

export function useRate(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: RatingBody) =>
      unwrap(await api.POST('/requests/{request_id}/rating', { params: { path: { request_id: id } }, body })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: MY_REQUESTS }),
  })
}
