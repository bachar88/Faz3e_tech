import { createRequire } from 'node:module'

import { ensurePins, expect, signInAs, test } from './helpers'

const AXE = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

type Violation = { id: string; help: string; nodes: { target: string[] }[] }

const SCREENS = [
  '/',
  '/list',
  '/r/{pin}',
  '/post',
  '/helper',
  '/assistant',
  '/org',
  '/review',
  '/cockpit',
  '/inspector',
  '/privacy',
  '/sim',
  '/signin',
]

test.describe('every screen meets WCAG 2.2 AA (axe)', () => {
  for (const screen of SCREENS) {
    test(screen, async ({ page }) => {
      const pin = await ensurePins(page.request)
      await signInAs(page, 'NightOwl', true)
      await page.goto(screen.replace('{pin}', pin.id))
      await page.getByRole('main').waitFor()
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined)
      await page.addScriptTag({ path: AXE })
      const violations = await page.evaluate(async (tags) => {
        const axe = (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: Violation[] }> } }).axe
        const result = await axe.run(document, { runOnly: { type: 'tag', values: tags } })
        return result.violations.map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target })) }))
      }, TAGS)
      const readable = violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')})`)
      expect(readable).toEqual([])
    })
  }
})
