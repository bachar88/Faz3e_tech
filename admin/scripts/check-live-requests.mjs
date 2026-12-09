// Run against a disposable local API with its live citizen UI.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, request } from 'playwright'

const origin = process.env.FAZ3A_TEST_ORIGIN
assert.ok(origin && ['localhost', '127.0.0.1'].includes(new URL(origin).hostname))
const tag = randomUUID().slice(0, 8)
const headers = { 'X-Faz3a': '1' }
const author = await request.newContext({ baseURL: origin, extraHTTPHeaders: headers })
const browser = await chromium.launch()
const helper = await browser.newContext({ baseURL: origin, permissions: ['geolocation'],
  geolocation: { latitude: 36.8065, longitude: 10.1815 }, viewport: { width: 390, height: 844 }, isMobile: true })
const errors = []
let url, closed = false

async function post(client, path, data, status = 200) {
  const response = await client.post(path, { headers, data })
  assert.equal(response.status(), status, await response.text())
  return response
}

try {
  await post(author, '/api/dev/login-as', { nickname: 'Author' + tag })
  await post(helper.request, '/api/dev/login-as', { nickname: 'Helper' + tag })
  await helper.routeWebSocket('**/api/ws', socket => socket.close())
  const page = await helper.newPage()
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/#nearby')
  await page.locator('[data-action=filters]').click()
  await page.locator('#filter-radius').selectOption('100')
  await page.locator('[data-action=apply-filters]').click()
  const initialOffers = page.waitForResponse(r => new URL(r.url()).pathname === '/api/offers' && r.request().method() === 'GET')
  await page.locator('.nearby-modes a[href="#nearby/offers"]').click()
  const result = await initialOffers
  assert.equal(result.status(), 200)
  assert.equal(new URL(result.url()).searchParams.get('radius_km'), '25')
  await page.locator('[data-offer-browse=filters]').click()
  assert.equal(await page.locator('#offer-filter-radius').inputValue(), '25')
  await page.locator('#offer-filter-radius').selectOption('50')
  const expanded = page.waitForResponse(r => new URL(r.url()).searchParams.get('radius_km') === '50')
  await page.locator('[data-offer-browse=apply-filters]').click()
  assert.equal((await expanded).status(), 200)
  await page.locator('.nearby-modes a[href="#nearby"]').click()
  await page.locator('[data-action=filters]').click()
  assert.equal(await page.locator('#filter-radius').inputValue(), '100')
  await page.locator('[data-action=reset-filters]').click()
  assert.equal(await page.locator('#filter-radius').inputValue(), '25')
  await page.locator('[data-action=apply-filters]').click()

  const title = 'Flat tire ' + tag
  const response = await post(author, '/api/requests', {
    category: 'transport', need: 'flat_tire', title, urgency: 2, lat: 33.8815, lon: 10.0982,
    meeting_note: 'Meet by the blue gate', turnstile_token: 'XXXX.DUMMY.TOKEN.XXXX',
  }, 201)
  const { id } = await response.json()
  url = '/api/requests/' + id
  await page.route('**' + url, route => route.fulfill({ status: 503, json: {} }))
  await page.goto('/#request/' + id)
  await page.locator('[data-action=retry-request]').waitFor()
  await page.unroute('**' + url)
  await page.locator('[data-action=retry-request]').click()
  await page.getByRole('heading', { name: title }).waitFor()

  await post(helper.request, url + '/accept')
  await page.goto('/#active/' + id)
  const chat = page.locator('#message-list')
  await chat.getByText('Meet by the blue gate', { exact: false }).waitFor()
  const composer = page.locator('#message-input')
  await composer.fill('Unsent draft')
  await post(author, url + '/messages', { body: 'See you at noon' }, 201)
  await chat.getByText('See you at noon', { exact: true }).waitFor({ timeout: 18000 })
  assert.equal(await composer.inputValue(), 'Unsent draft')
  assert.ok(await composer.evaluate(input => document.activeElement === input))
  await post(author, url + '/confirm')
  closed = true
  await composer.waitFor({ state: 'detached', timeout: 18000 })
  await page.reload()
  await chat.getByText('See you at noon', { exact: true }).waitFor()
  assert.equal(await chat.getByText('See you at noon', { exact: true }).count(), 1)
  await page.goto('/#activity')
  await page.locator('[data-flow-action=activity-past]').click()
  await page.locator('a[href="#active/' + id + '"]').first().waitFor()
  const org = await (await post(author, '/api/orgs', {
    name: 'Clinic ' + tag, city: 'Tunis', kind: 'hospital', contact_email: tag + '@example.org',
  }, 201)).json()
  const reviewer = await request.newContext({ baseURL: origin })
  try {
    await post(reviewer, '/api/dev/login-as', { nickname: 'Review' + tag, admin: true })
    await post(reviewer, '/api/admin/orgs/' + org.id + '/verify')
  } finally { await reviewer.dispose() }
  const group = await (await post(author, '/api/orgs/' + org.id + '/requests', {
    title: 'Donors ' + tag, category: 'medical', need: 'blood', urgency: 2, capacity: 2,
    lat: 36.8065, lon: 10.1815, blood_groups: ['O+'], turnstile_token: 'XXXX.DUMMY.TOKEN.XXXX',
  }, 201)).json()
  url = '/api/requests/' + group.id
  closed = false
  await post(helper.request, url + '/accept')
  await page.goto('/#active/' + group.id)
  await page.locator('#message-input').waitFor()
  const organizer = await browser.newPage({ baseURL: origin, storageState: await author.storageState() })
  organizer.on('pageerror', error => errors.push(error.message))
  await organizer.goto('/#active/' + group.id)
  await organizer.locator('#message-input').fill('Welcome, first volunteer')
  await organizer.locator('#message-form button[type=submit]').click()
  await page.locator('#message-list').getByText('Welcome, first volunteer', { exact: true }).waitFor({ timeout: 18000 })
  assert.equal((await (await author.get(url)).json()).status, 'open')
  const volunteer = await request.newContext({ baseURL: origin })
  try {
    await post(volunteer, '/api/dev/login-as', { nickname: 'Donor' + tag })
    await post(volunteer, url + '/accept')
    await post(author, url + '/confirm')
    closed = true
    await organizer.reload()
    for (const [nickname, stars] of [['Helper' + tag, 5], ['Donor' + tag, 3]]) {
      await organizer.locator('[data-flow-action=rate]').click()
      await organizer.locator('#rating-helper').selectOption(nickname)
      await organizer.locator('[data-flow-rating="' + stars + '"]').click()
      const saved = organizer.waitForResponse(r => new URL(r.url()).pathname === url + '/rating')
      await organizer.locator('[data-flow-action=save-rating]').click()
      assert.equal((await saved).status(), 204)
      await organizer.locator('#rating-helper').waitFor({ state: 'detached' })
      if (stars === 5) assert.equal((await (await volunteer.get('/api/me')).json()).rating_count, 0)
    }
    const requests = await (await author.get('/api/me/requests')).json()
    const ratings = Object.fromEntries(requests.find(r => r.id === group.id).helpers.map(h => [h.nickname, h.stars]))
    assert.deepEqual(ratings, { ['Helper' + tag]: 5, ['Donor' + tag]: 3 })
  } finally { await volunteer.dispose() }
  const guest = await browser.newPage({ baseURL: origin })
  guest.on('pageerror', error => errors.push(error.message))
  await guest.route('**/config.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'window.FAZ3A_CONFIG = { live: true, turnstileSitekey: "test" };',
  }))
  let loads = 0
  await guest.route('https://challenges.cloudflare.com/turnstile/v0/api.js*', route => {
    if (++loads === 1) return route.abort()
    return route.fulfill({ contentType: 'text/javascript',
      body: 'window.turnstile = { render: (_, options) => options.callback("XXXX.DUMMY.TOKEN.XXXX") };',
    })
  })
  await guest.goto('/#auth/signup')
  await guest.locator('#live-email').fill(tag + '@example.org')
  const password = randomUUID()
  await guest.locator('#live-password').fill(password)
  await guest.locator('#live-auth-form button[type=submit]').click()
  await guest.locator('#auth-submit-error').waitFor()
  await guest.locator('#live-password').fill(password)
  const signup = guest.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/password/register')
  await guest.locator('#live-auth-form button[type=submit]').click()
  assert.ok((await signup).ok())
  assert.equal(loads, 2)
  assert.deepEqual(errors, [])
  console.log('Passed filters, detail retry, private note, disconnected chat, draft focus, helper history, group chat and ratings, and signup retry')
} finally {
  if (url && !closed) await author.post(url + '/cancel', { headers })
  await browser.close()
  await author.dispose()
}
