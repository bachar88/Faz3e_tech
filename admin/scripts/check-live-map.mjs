// Run against a disposable local development server with its citizen web UI.
// FAZ3A_TEST_ORIGIN=http://localhost:8095 node scripts/check-live-map.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'

const origin = process.env.FAZ3A_TEST_ORIGIN
assert.ok(origin && ['localhost', '127.0.0.1'].includes(new URL(origin).hostname), 'Set FAZ3A_TEST_ORIGIN to a local test server')
const tunis = { latitude: 36.8065, longitude: 10.1815 }
const sousse = { latitude: 35.8256, longitude: 10.6084 }
const monastir = { latitude: 35.7643, longitude: 10.8113 }
const tag = randomUUID().slice(0, 8)
const author = await request.newContext({ baseURL: origin, extraHTTPHeaders: { 'X-Faz3a': '1' } })
const browser = await chromium.launch()
const ids = new Set()
const errors = []

async function postPin(city, label) {
  const title = `Map test ${tag} ${label}`
  const response = await author.post('/api/requests', { data: {
    lat: city.latitude, lon: city.longitude, category: 'transport', need: 'flat_tire',
    urgency: 2, title, turnstile_token: 'XXXX.DUMMY.TOKEN.XXXX',
  } })
  assert.equal(response.status(), 201, await response.text())
  const { id } = await response.json()
  ids.add(id)
  return { id, title }
}
async function cancelPin(id) {
  const response = await author.post(`/api/requests/${id}/cancel`)
  assert.equal(response.status(), 204)
  ids.delete(id)
}

async function viewer(city, { offlineSocket = false, prompt = false } = {}) {
  const context = await browser.newContext({ baseURL: origin, geolocation: city, permissions: prompt ? [] : ['geolocation'],
    ...(prompt && { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
  })
  if (offlineSocket) {
    await context.routeWebSocket('**/api/ws', socket => socket.close())
    const login = await context.request.post('/api/dev/login-as', {
      headers: { 'X-Faz3a': '1' }, data: { nickname: 'Viewer' + tag },
    })
    assert.equal(login.status(), 200)
  }
  const page = await context.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.url().includes('/api/pins?') && !r.ok()) errors.push('GET pins ' + r.status()) })
  await page.addInitScript(() => {
    window.locationRequests = 0
    const locate = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation)
    navigator.geolocation.getCurrentPosition = (...args) => { window.locationRequests++; locate(...args) }
  })
  await page.goto('/#nearby', { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.locationRequests > 0)
  if (prompt) {
    await context.grantPermissions(['geolocation'])
    await page.locator('[data-action=locate]').click()
  }
  await page.waitForFunction(({ latitude, longitude }) => map && map.getCenter().distanceTo([latitude, longitude]) < 250, city)
  return page
}

function marker(page, title) { return page.locator('.map-pin').and(page.getByTitle(title, { exact: false })) }
async function visitMonastir(page) {
  const response = page.waitForResponse(r => r.url().includes('/api/pins?') && r.ok())
  await page.evaluate(({ latitude, longitude }) => map.setView([latitude, longitude], 14, { animate: false }), monastir)
  await response
}

try {
  const login = await author.post('/api/dev/login-as', { data: { nickname: 'Map' + tag } })
  assert.equal(login.status(), 200, 'Local dev login is required')
  const manual = await browser.newPage({ baseURL: origin })
  await manual.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_, denied) => denied({ code: 1, message: 'Permission denied' })
  })
  await manual.goto('/#nearby')
  await manual.locator('.location-trigger').click()
  await manual.locator('#picker-area').selectOption('Sousse')
  await manual.locator('[data-action=confirm-picker]').click()
  await manual.reload()
  await manual.waitForFunction(() => map && ui.area === 'Sousse' && map.getCenter().distanceTo(AREAS.Sousse) < 250)
  await manual.close()

  const mobile = await viewer(sousse, { prompt: true })
  await mobile.goto('/#request/new')
  await mobile.waitForFunction(() => draft.coordinates[0] === AREAS['My location'][0])
  assert.ok(await mobile.evaluate(() => L.latLng(draft.coordinates).distanceTo([35.8256, 10.6084]) < 250))
  await mobile.goto('/#about')
  await mobile.locator('.about-view').waitFor()
  assert.equal(await mobile.getByText('وين نوصلو من هنا').count(), 0)
  await mobile.context().setGeolocation(monastir)
  await mobile.goto('/#nearby')
  await mobile.reload()
  await mobile.waitForFunction(() => map && map.getCenter().distanceTo([35.7643, 10.8113]) < 250)

  const local = await postPin(tunis, 'nearby')
  const remote = await postPin(monastir, 'existing')
  const page = await viewer(tunis)
  await marker(page, local.title).waitFor()
  await visitMonastir(page)
  await marker(page, remote.title).click()
  await page.locator(`#map-preview a[href="#request/${remote.id}"]`).waitFor()
  assert.equal(await page.locator(`[data-request-card="${remote.id}"]`).count(), 0)
  assert.equal(await page.locator(`[data-request-card="${local.id}"]`).count(), 1)
  await cancelPin(remote.id)
  await marker(page, remote.title).waitFor({ state: 'detached' })
  const started = Date.now()
  const instant = await postPin(monastir, 'live')
  await marker(page, instant.title).waitFor({ timeout: 3500 })
  console.log('New pin visible via WebSocket in', Date.now() - started, 'ms including publication')

  const fallback = await viewer(tunis, { offlineSocket: true })
  await visitMonastir(fallback)
  await marker(fallback, instant.title).waitFor()
  await cancelPin(instant.id)
  const fallbackStart = Date.now()
  const recovered = await postPin(monastir, 'poll')
  await marker(fallback, recovered.title).waitFor({ timeout: 16000 })
  console.log('New pin visible with WebSocket disconnected in', Date.now() - fallbackStart, 'ms including publication')
  await page.evaluate(() => map.setView([34.3, 9.6], 6, { animate: false }))
  await marker(page, local.title).waitFor()
  await marker(page, recovered.title).waitFor()
  assert.equal(await fallback.locator('#live-pin-notice').count(), 0)
  await cancelPin(local.id)
  const alert = await postPin(tunis, 'nearby alert')
  await fallback.locator(`#live-pin-notice a[href="#request/${alert.id}"]`).waitFor({ timeout: 16000 })
  assert.deepEqual(errors, [])
  console.log('Passed location, draft coordinates, About, remote map preview, nearby radius, live updates and country zoom')
} finally {
  for (const id of ids) await cancelPin(id)
  await browser.close()
  await author.dispose()
}
