import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { ME } from './auth'
import { api, type Schemas, unwrap } from './client'
import { useRequestChanged, type RequestPrivate } from './requests'

export type OrgCreate = Schemas['OrgCreate']
export type OrgMine = Schemas['OrgMine']
export type OrgAdmin = Schemas['OrgAdmin']
export type OfficialRequestCreate = Schemas['OfficialRequestCreate']
export type ReportCreate = Schemas['ReportCreate']
export type ReportAdmin = Schemas['ReportAdmin']

const ADMIN_ORGS = ['admin', 'orgs'] as const
const ADMIN_REPORTS = ['admin', 'reports'] as const

export function useRegisterOrg() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: OrgCreate) => unwrap(await api.POST('/orgs', { body })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ME }),
  })
}

export function usePostOfficial() {
  const changed = useRequestChanged()
  return useMutation({
    mutationFn: async ({ orgId, body }: { orgId: string; body: OfficialRequestCreate }): Promise<RequestPrivate> =>
      unwrap(await api.POST('/orgs/{org_id}/requests', { params: { path: { org_id: orgId } }, body })),
    onSuccess: (request) => changed(request.id, request),
  })
}

export function useReport() {
  return useMutation({
    mutationFn: async (body: ReportCreate) => unwrap(await api.POST('/reports', { body })),
  })
}

export function useAdminOrgs(enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_ORGS,
    queryFn: async ({ signal }): Promise<OrgAdmin[]> => unwrap(await api.GET('/admin/orgs', { signal })),
    enabled,
  })
}

export function useReviewOrg() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, verdict }: { id: string; verdict: 'verify' | 'reject' }) => {
      const params = { params: { path: { org_id: id } } }
      return unwrap(
        verdict === 'verify'
          ? await api.POST('/admin/orgs/{org_id}/verify', params)
          : await api.POST('/admin/orgs/{org_id}/reject', params),
      )
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ADMIN_ORGS }),
  })
}

export function useAdminReports(enabled: boolean) {
  return useQuery({
    queryKey: ADMIN_REPORTS,
    queryFn: async ({ signal }): Promise<ReportAdmin[]> => unwrap(await api.GET('/admin/reports', { signal })),
    enabled,
  })
}

export function useResolveReport() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, status }: { id: number; status: 'upheld' | 'dismissed' }) =>
      unwrap(
        await api.POST('/admin/reports/{report_id}/resolve', {
          params: { path: { report_id: id } },
          body: { status },
        }),
      ),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ADMIN_REPORTS }),
  })
}

export function useBan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (nickname: string) =>
      unwrap(await api.POST('/admin/users/{nickname}/ban', { params: { path: { nickname } } })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ADMIN_REPORTS }),
  })
}
