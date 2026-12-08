import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { api, type Schemas, unwrap } from './client'

export type Message = Schemas['Message']

export const messagesKey = (requestId: string) => ['messages', requestId] as const

export function addMessages(queryClient: QueryClient, requestId: string, added: Message[]): void {
  queryClient.setQueryData<Message[]>(messagesKey(requestId), (old) => {
    if (!old) return old
    const known = new Set(old.map((message) => message.id))
    const fresh = added.filter((message) => !known.has(message.id))
    return fresh.length ? [...old, ...fresh].sort((a, b) => a.id - b.id) : old
  })
}

export function useMessages(requestId: string, enabled: boolean) {
  return useQuery({
    queryKey: messagesKey(requestId),
    queryFn: async ({ signal }): Promise<Message[]> =>
      unwrap(await api.GET('/requests/{request_id}/messages', { params: { path: { request_id: requestId } }, signal })),
    enabled,
    staleTime: Infinity,
  })
}

export function useSendMessage(requestId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: string): Promise<Message> =>
      unwrap(
        await api.POST('/requests/{request_id}/messages', {
          params: { path: { request_id: requestId } },
          body: { body },
        }),
      ),
    onSuccess: (message) => addMessages(queryClient, requestId, [message]),
  })
}
