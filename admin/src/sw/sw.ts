/// <reference lib="webworker" />
import { ExpirationPlugin } from 'workbox-expiration'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>
}

const API = import.meta.env.VITE_API_BASE ?? '/api'
const BASE = import.meta.env.BASE_URL
const ICON = `${BASE}icons/icon-192.png`
const BADGE = `${BASE}icons/badge-96.png`
const CATEGORY: Record<string, string> = {
  transport: 'Transport',
  medical: 'Medical',
  essentials: 'Essentials',
  energy: 'Energy',
}

precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()

registerRoute(
  ({ url, sameOrigin }) => sameOrigin && /\/assets\/(MapCanvas|maplibre-gl-worker)-[\w-]+\.(m?js|css)$/.test(url.pathname),
  new CacheFirst({
    cacheName: 'faz3a-map',
    plugins: [new ExpirationPlugin({ maxEntries: 6, purgeOnQuotaError: true })],
  }),
)
if (import.meta.env.PROD) {
  registerRoute(new NavigationRoute(createHandlerBoundToURL(`${BASE}index.html`), { allowlist: [new RegExp(`^${BASE}`)], denylist: [/^\/api\//] }))
}

self.addEventListener('install', () => void self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

type AlertPush = {
  type: 'alert'
  alert_id: number
  request_id: string
  category: string
  urgency: number
  title: string
  area_label: string | null
  distance_km: number | null
  ack: string
}
type NoticePush = {
  type: 'taken' | 'accepted_by' | 'withdrawn' | 'confirmed' | 'no_helper_yet'
  request_id: string
  title?: string
  text?: string
}
type Push = AlertPush | NoticePush

function ack(alert: Pick<AlertPush, 'alert_id' | 'ack'>, what: 'delivered' | 'opened'): Promise<unknown> {
  return fetch(`${API}/alerts/${alert.alert_id}/${what}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Faz3a': '1' },
    body: JSON.stringify({ ack: alert.ack }),
    credentials: 'omit',
  }).catch(() => undefined)
}

function alertBody(alert: AlertPush): string {
  const where = alert.area_label ? `, ${alert.area_label}` : ''
  const far = alert.distance_km === null ? '' : `, about ${alert.distance_km} km from you`
  return `${CATEGORY[alert.category] ?? 'Help'}${where}${far}.`
}

async function show(push: Push): Promise<void> {
  if (push.type === 'alert') {
    await self.registration.showNotification(push.title, {
      body: alertBody(push),
      tag: push.request_id,
      icon: ICON,
      badge: BADGE,
      data: push,
      requireInteraction: push.urgency === 3,
      ...({ renotify: push.urgency === 3 } as NotificationOptions),
    })
    await ack(push, 'delivered')
    return
  }
  const taken = push.type === 'taken'
  await self.registration.showNotification(push.title ?? 'Faz3a', {
    body: push.text ?? (taken ? 'Someone else accepted this request a moment ago.' : ''),
    tag: taken ? push.request_id : `${push.type}:${push.request_id}`,
    icon: ICON,
    badge: BADGE,
    data: push,
    silent: taken,
  })
}

self.addEventListener('push', (event) => {
  let push: Push | null = null
  try {
    push = event.data?.json() as Push
  } catch {
    push = null
  }
  if (push) event.waitUntil(show(push))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const push = event.notification.data as Push | undefined
  if (!push) return
  const url = `${BASE}r/${push.request_id}`
  event.waitUntil(
    (async () => {
      if (push.type === 'alert') await ack(push, 'opened')
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin)
      if (open) {
        await open.focus()
        await open.navigate(url)
      } else {
        await self.clients.openWindow(url)
      }
    })(),
  )
})
