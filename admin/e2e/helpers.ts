import { type APIRequestContext, expect, type Page, test as base } from '@playwright/test'

export const GRAND_TUNIS = '9.9,36.6,10.45,37.0'

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await use(errors)
      expect(errors, 'uncaught errors on the page').toEqual([])
    },
    { auto: true },
  ],
})
export { expect }

export async function signInAs(page: Page, nickname: string, admin = false): Promise<void> {
  const response = await page.request.post('/api/dev/login-as', {
    headers: { 'X-Faz3a': '1' },
    data: { nickname, admin },
  })
  expect(response.status(), 'POST /dev/login-as (is the API in dev mode on :8000?)').toBe(200)
}

export async function ensurePins(request: APIRequestContext): Promise<{ id: string; title: string }> {
  const read = async () => (await (await request.get(`/api/pins?bbox=${GRAND_TUNIS}`)).json()) as PinCollection
  let pins = await read()
  if (pins.features.length === 0) {
    const seeded = await request.post('/api/dev/seed', {
      headers: { 'X-Faz3a': '1' },
      data: { helpers: 500, requests: 60, replace: true },
    })
    expect(seeded.status()).toBe(200)
    pins = await read()
  }
  expect(pins.features.length, 'pins in Grand Tunis').toBeGreaterThan(0)
  const { id, title } = pins.features[0].properties
  return { id, title }
}

type PinCollection = { features: { properties: { id: string; title: string } }[] }

export async function openLedger(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: /^Ledger/ })
  if (await toggle.isVisible()) await toggle.click()
}
