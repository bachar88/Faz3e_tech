import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { socket } from '../realtime/socket'
import { api, type Schemas, unwrap } from './client'

export type Me = Schemas['Me']

export const ME = ['me'] as const

export function useMe() {
  return useQuery({
    queryKey: ME,
    queryFn: async ({ signal }): Promise<Me | null> => {
      const result = await api.GET('/me', { signal })
      if (result.response.status === 401) return null
      return unwrap(result)
    },
    staleTime: 60_000,
    retry: false,
  })
}

function useSignedInAs() {
  const queryClient = useQueryClient()
  return (me: Me | null) => {
    queryClient.setQueryData(ME, me)
    socket.restart()
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== ME[0] })
  }
}

export function useLoginAs() {
  const signedInAs = useSignedInAs()
  return useMutation({
    mutationFn: async (body: { nickname: string; admin: boolean }) =>
      unwrap(await api.POST('/dev/login-as', { body })),
    onSuccess: signedInAs,
  })
}

export function useGoogleSignIn() {
  const signedInAs = useSignedInAs()
  return useMutation({
    mutationFn: async (idToken: string) =>
      unwrap(await api.POST('/auth/google', { body: { id_token: idToken } })),
    onSuccess: signedInAs,
  })
}

export function useEmailStart() {
  return useMutation({
    mutationFn: async (body: { email: string; turnstile_token: string }) =>
      unwrap(await api.POST('/auth/email/start', { body })),
  })
}

export function useEmailVerify() {
  const signedInAs = useSignedInAs()
  return useMutation({
    mutationFn: async (body: { email: string; code: string }) =>
      unwrap(await api.POST('/auth/email/verify', { body })),
    onSuccess: signedInAs,
  })
}

export function useSignOut() {
  const signedInAs = useSignedInAs()
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/auth/logout')),
    onSuccess: () => signedInAs(null),
  })
}
