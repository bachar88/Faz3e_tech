// Faz3a service worker: shows alerts and notices pushed by the server.
// It also clears caches left by the old admin worker that used to live at /.
const CATEGORY = { Transport: 'نقل', Medical: 'صحّة', Essentials: 'ضروريات', Energy: 'طاقة' };
const ICON = '/assets/favicon.svg';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) await caches.delete(key);
  await self.clients.claim();
})()));

function ack(push, what) {
  return fetch(`/api/alerts/${push.alert_id}/${what}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Faz3a': '1' },
    body: JSON.stringify({ ack: push.ack }),
    credentials: 'omit',
  }).catch(() => undefined);
}

const NOTICE = {
  taken: 'واحد آخر قبل الطلب هذا.',
  accepted_by: 'فمّا شكون قبل يعاونك.',
  withdrawn: 'اللي كان باش يعاونك انسحب. باش ننبّهو ناس أخرين.',
  confirmed: 'المعاونة تأكّدت. يعطيكم الصحة!',
  no_helper_yet: 'مازال ما لقيناش شكون يعاون. وسّعنا البحث.',
};

async function show(push) {
  if (push.type === 'alert') {
    const where = push.area_label ? ` · ${push.area_label}` : '';
    const far = push.distance_km == null ? '' : ` · ${push.distance_km} كم منك`;
    await self.registration.showNotification(push.title || 'فزعة', {
      body: `${CATEGORY[push.category] || 'معاونة'}${where}${far}`,
      tag: String(push.request_id), icon: ICON, badge: ICON, data: push, dir: 'rtl', lang: 'ar',
      requireInteraction: push.urgency === 3, renotify: push.urgency === 3,
    });
    await ack(push, 'delivered');
    return;
  }
  await self.registration.showNotification(push.title || 'فزعة', {
    body: push.text || NOTICE[push.type] || '',
    tag: `${push.type}:${push.request_id}`, icon: ICON, badge: ICON, data: push, dir: 'rtl', lang: 'ar',
    silent: push.type === 'taken',
  });
}

self.addEventListener('push', event => {
  let push = null;
  try { push = event.data && event.data.json(); } catch { push = null; }
  if (push) event.waitUntil(show(push));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const push = event.notification.data;
  if (!push) return;
  const url = `/#${push.type === 'alert' || push.type === 'taken' ? 'request' : 'active'}/${push.request_id}`;
  event.waitUntil((async () => {
    if (push.type === 'alert') await ack(push, 'opened');
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find(client => new URL(client.url).origin === self.location.origin && !new URL(client.url).pathname.startsWith('/admin'));
    if (open) { await open.focus(); await open.navigate(url); }
    else await self.clients.openWindow(url);
  })());
});
