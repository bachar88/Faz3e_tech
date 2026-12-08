import { ensurePins, expect, openLedger, signInAs, test } from './helpers'

test('the map loads and a pin opens', async ({ page }) => {
  await ensurePins(page.request)
  await page.goto('/')
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible()

  await openLedger(page)
  await page.getByRole('link', { name: 'Pins in view' }).click()
  const list = page.getByRole('region', { name: 'Pins in view' })
  await expect(list.getByRole('heading', { name: 'Pins in view' })).toBeVisible()
  const first = list.getByRole('listitem').first().getByRole('link')
  const title = (await first.locator('span > span').first().textContent())?.trim() ?? ''
  await first.click()

  await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 2, name: title })).toBeVisible()
  await expect(page.getByText('Status')).toBeVisible()
})

test('the cockpit renders', async ({ page }) => {
  await signInAs(page, 'NightOwl', true)
  await page.goto('/')
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible()
  await page.goto('/cockpit')
  await expect(page.getByRole('heading', { level: 1, name: 'Cockpit' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Latency over time' })).toBeVisible()
  const routes = page.locator('table', { hasText: 'GET /pins' })
  await expect(routes).toBeVisible()
  await expect(routes.getByRole('columnheader', { name: 'p95' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Life of a request' })).toBeVisible()
})

test('the keyboard reaches a pin, with a visible focus ring', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'a hardware keyboard is a desktop matter')
  await ensurePins(page.request)
  await page.goto('/')
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible()

  const list = page.getByRole('link', { name: 'Pins in view' })
  for (let presses = 0; presses < 40 && !(await list.evaluate((el) => el === document.activeElement)); presses++) {
    await page.keyboard.press('Tab')
  }
  await expect(list).toBeFocused()
  const ring = await list.evaluate((el) => {
    const style = getComputedStyle(el)
    return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`
  })
  expect(ring).toBe('solid 2px rgb(13, 122, 113) 2px')
  await page.keyboard.press('Enter')

  await expect(page.getByRole('heading', { name: 'Pins in view' })).toBeFocused()
  const first = page.getByRole('region', { name: 'Pins in view' }).getByRole('listitem').first().getByRole('link')
  for (let presses = 0; presses < 5 && !(await first.evaluate((el) => el === document.activeElement)); presses++) {
    await page.keyboard.press('Tab')
  }
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/r\/[0-9a-f-]{36}$/)
})
