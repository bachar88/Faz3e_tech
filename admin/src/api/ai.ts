import { useMutation } from '@tanstack/react-query'

import { API_BASE, api, ApiError, type Schemas, unwrap } from './client'
import { tracked } from './inflight'

export type Draft = Schemas['Draft']
export type ChatMessage = Schemas['ChatMessage']
export type ChatEvent = Schemas['ChatEvent']

export function useDraft() {
  return useMutation({
    mutationFn: async (text: string): Promise<Draft> => unwrap(await api.POST('/ai/draft', { body: { text } })),
  })
}

export function askAssistant(
  messages: ChatMessage[],
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void> {
  return tracked(stream(messages, onText, signal))
}

async function stream(messages: ChatMessage[], onText: (text: string) => void, signal: AbortSignal): Promise<void> {
  const response = await fetch(`${API_BASE}/ai/chat`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Faz3a': '1', Accept: 'text/event-stream' },
    body: JSON.stringify({ messages }),
    signal,
  })
  if (!response.ok || !response.body) {
    const body: unknown = await response.json().catch(() => null)
    if (body && typeof body === 'object' && 'error' in body) {
      const { code, message } = (body as Schemas['ErrorResponse']).error
      throw new ApiError(response.status, code, message)
    }
    throw new ApiError(response.status, 'http_error', `The API answered ${response.status}.`)
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    let end = buffer.indexOf('\n\n')
    while (end !== -1) {
      const frame = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      end = buffer.indexOf('\n\n')
      const data = frame
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n')
      if (!data) continue
      const event = JSON.parse(data) as ChatEvent
      if (event.type === 'delta') onText(event.text)
      else if (event.type === 'error') throw new ApiError(503, 'ai_unavailable', event.text)
      else return
    }
  }
}
