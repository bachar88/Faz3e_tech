import { useEffect, useEffectEvent } from 'react'

import { API_BASE, type Schemas } from '../api/client'

export type ServerEvent = Schemas['WsServerEvent']
export type EventOf<T extends ServerEvent['type']> = Extract<ServerEvent, { type: T }>
type BBox = readonly [number, number, number, number]
type Handler = (event: ServerEvent) => void

const MIN_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 30_000

function socketUrl(): string {
  const base = new URL(API_BASE, window.location.href)
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  base.pathname = `${base.pathname.replace(/\/$/, '')}/ws`
  return base.toString()
}

class Socket {
  private ws: WebSocket | null = null
  private handlers = new Set<Handler>()
  private reconnected = new Set<() => void>()
  private view: BBox | null = null
  private watching: string | null = null
  private metricsWanted = 0
  private backoff = MIN_BACKOFF_MS
  private timer: number | undefined
  private started = false
  private everOpened = false
  private immediate = false

  start(): void {
    if (this.started) return
    this.started = true
    this.open()
  }

  restart(): void {
    if (!this.started) return
    this.immediate = true
    this.ws?.close()
  }

  setView(bbox: BBox): void {
    this.view = bbox
    this.send({ type: 'view', bbox: [...bbox] })
  }

  watch(requestId: string | null): void {
    if (this.watching === requestId) return
    this.watching = requestId
    this.send({ type: 'watch', request_id: requestId })
  }

  wantMetrics(): () => void {
    this.metricsWanted += 1
    if (this.metricsWanted === 1) this.send({ type: 'metrics', on: true })
    return () => {
      this.metricsWanted -= 1
      if (this.metricsWanted === 0) this.send({ type: 'metrics', on: false })
    }
  }

  on(handler: Handler): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  onReconnect(callback: () => void): () => void {
    this.reconnected.add(callback)
    return () => this.reconnected.delete(callback)
  }

  private send(message: Schemas['WsClientMessage']): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message))
  }

  private open(): void {
    window.clearTimeout(this.timer)
    const ws = new WebSocket(socketUrl())
    this.ws = ws
    ws.onopen = () => {
      this.backoff = MIN_BACKOFF_MS
      if (this.view) this.send({ type: 'view', bbox: [...this.view] })
      if (this.watching) this.send({ type: 'watch', request_id: this.watching })
      if (this.metricsWanted > 0) this.send({ type: 'metrics', on: true })
      if (this.everOpened) for (const callback of this.reconnected) callback()
      this.everOpened = true
    }
    ws.onmessage = (message) => {
      let event: ServerEvent
      try {
        event = JSON.parse(String(message.data)) as ServerEvent
      } catch {
        return
      }
      for (const handler of this.handlers) handler(event)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      const delay = this.immediate ? 0 : this.backoff * (0.8 + Math.random() * 0.4)
      if (!this.immediate) this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS)
      this.immediate = false
      this.timer = window.setTimeout(() => this.open(), delay)
    }
  }
}

export const socket = new Socket()

export function useSocketEvent<T extends ServerEvent['type']>(type: T, handler: (event: EventOf<T>) => void): void {
  const onEvent = useEffectEvent((event: EventOf<T>) => handler(event))
  useEffect(
    () =>
      socket.on((event) => {
        if (event.type === type) onEvent(event as EventOf<T>)
      }),
    [type],
  )
}
