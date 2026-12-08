import { api, unwrap } from '../api/client'

export type PushSupport = 'supported' | 'needs-home-screen' | 'unsupported'

function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true)
}

export function pushSupport(): PushSupport {
  if (isIos() && !isStandalone()) return 'needs-home-screen'
  const ready = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  return ready ? 'supported' : 'unsupported'
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function sameKey(current: ArrayBuffer | null, expected: Uint8Array): boolean {
  if (!current) return false
  const have = new Uint8Array(current)
  return have.length === expected.length && have.every((byte, i) => byte === expected[i])
}

export type PushResult = { state: 'subscribed' } | { state: 'denied' } | { state: 'failed'; message: string }

export async function enablePush(): Promise<PushResult> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return { state: 'denied' }
  try {
    const { key } = unwrap(await api.GET('/push/public-key'))
    if (!key) return { state: 'failed', message: 'The API has no push key yet. Run make vapid, then restart the API.' }
    const applicationServerKey = keyBytes(key)
    const registration = await navigator.serviceWorker.ready
    let subscription = await registration.pushManager.getSubscription()
    if (subscription && !sameKey(subscription.options.applicationServerKey, applicationServerKey)) {
      await subscription.unsubscribe()
      subscription = null
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
    const { endpoint, keys } = subscription.toJSON()
    if (!endpoint || !keys?.p256dh || !keys.auth) return { state: 'failed', message: 'The browser gave an incomplete subscription.' }
    unwrap(await api.POST('/me/push', { body: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } }))
    return { state: 'subscribed' }
  } catch (error) {
    return { state: 'failed', message: error instanceof Error ? error.message : 'Push could not be turned on.' }
  }
}
