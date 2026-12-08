import { create } from 'zustand'

import { askAssistant, type ChatMessage } from '../api/ai'

const KEPT = 20

type Assistant = {
  messages: ChatMessage[]
  answering: boolean
  error: string | null
  ask: (question: string) => void
  stop: () => void
  clear: () => void
}

let controller: AbortController | null = null

export const useAssistant = create<Assistant>()((set, get) => ({
  messages: [],
  answering: false,
  error: null,

  ask: (question) => {
    if (get().answering) return
    const history: ChatMessage[] = [...get().messages, { role: 'user', content: question }]
    set({ messages: [...history, { role: 'assistant', content: '' }], answering: true, error: null })
    controller = new AbortController()
    const append = (text: string) =>
      set((state) => {
        const messages = state.messages.slice()
        const last = messages[messages.length - 1]
        messages[messages.length - 1] = { ...last, content: last.content + text }
        return { messages }
      })
    askAssistant(history.slice(-KEPT), append, controller.signal)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        set({ error: error instanceof Error ? error.message : 'The assistant isn’t available right now.' })
      })
      .finally(() => {
        controller = null
        set((state) => {
          const last = state.messages[state.messages.length - 1]
          const messages = last?.role === 'assistant' && last.content === '' ? state.messages.slice(0, -1) : state.messages
          return { messages, answering: false }
        })
      })
  },

  stop: () => controller?.abort(),
  clear: () => {
    controller?.abort()
    set({ messages: [], error: null })
  },
}))
