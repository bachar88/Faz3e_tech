import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { PINS } from './requests'
import { api, ApiError, type Schemas, unwrap } from './client'

export type SimStatus = Schemas['SimStatus']
export type SimSettings = Schemas['SimSettings']
export type SeedIn = Schemas['SeedIn']
export type PrivacyAudit = Schemas['PrivacyAudit']
export type DevExact = Schemas['DevExact']

export const SIM_STATUS = ['dev', 'sim'] as const

export const SIM_DEFAULTS: SimSettings = { posts_per_min: 6, accept_prob: 0.25, time_scale: 10 }

export function isProdApi(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

export function useSimStatus() {
  return useQuery({
    queryKey: SIM_STATUS,
    queryFn: async ({ signal }) => unwrap(await api.GET('/dev/sim/status', { signal })),
    refetchInterval: (query) => (query.state.data?.running ? 1000 : 5000),
    retry: false,
  })
}

export function useStartSim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (settings: SimSettings) => unwrap(await api.POST('/dev/sim/start', { body: settings })),
    onSuccess: (status) => queryClient.setQueryData(SIM_STATUS, status),
  })
}

export function useStopSim() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/dev/sim/stop')),
    onSuccess: (status) => queryClient.setQueryData(SIM_STATUS, status),
  })
}

export function useSeed() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: SeedIn) => unwrap(await api.POST('/dev/seed', { body })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: PINS }),
  })
}

export function usePrivacyAudit() {
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/dev/privacy-audit')),
  })
}

export function useDevExact(id: string | null) {
  return useQuery({
    queryKey: ['dev', 'exact', id],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/dev/requests/{request_id}/exact', { params: { path: { request_id: id ?? '' } }, signal })),
    enabled: id !== null,
    retry: false,
    staleTime: Infinity,
  })
}
