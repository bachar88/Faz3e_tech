import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants as zlib } from 'node:zlib'

import { chromium } from '@playwright/test'
import lighthouse from 'lighthouse'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4300
const urlFlag = process.argv.indexOf('--url')
const LIVE = urlFlag === -1 ? null : new URL(process.argv[urlFlag + 1] ?? '').origin
const ORIGIN = LIVE ?? `http://localhost:${PORT}`
const DEBUG_PORT = 9333
const RUNS = 3
const API_READY = 'http://localhost:8000/readyz'
const MAPLIBRE = /maplibre|MapCanvas/

const BUDGETS = [
  { id: 'js', label: 'JS on first load, without MapLibre, Brotli', max: 150, unit: 'KB' },
  { id: 'lcp', label: 'LCP', max: 2500, unit: 'ms' },
  { id: 'inp', label: 'INP, tapping through the app', max: 200, unit: 'ms' },
  { id: 'cls', label: 'CLS', max: 0.1, unit: '' },
]
const PHONE = { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true }
const SETTLE_MS = 700

function fail(message) {
  console.error(`\n${message}`)
  process.exit(1)
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

async function waitFor(url, seconds) {
  for (let i = 0; i < seconds * 4; i++) {
    try {
      if ((await fetch(url)).ok) return true
    } catch {
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return false
}

function brotliBytes(url) {
  const file = join(ROOT, 'dist', new URL(url).pathname)
  if (!existsSync(file)) return null
  return brotliCompressSync(readFileSync(file), { params: { [zlib.BROTLI_PARAM_QUALITY]: 11 } }).length
}

async function measureInp(browser) {
  const context = await browser.newContext(PHONE)
  const page = await context.newPage()
  await page.addInitScript(() => {
    const seen = new Map()
    window.__interactions = seen
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.interactionId) seen.set(entry.interactionId, Math.max(seen.get(entry.interactionId) ?? 0, entry.duration))
      }
    }).observe({ type: 'event', buffered: true, durationThreshold: 16 })
  })
  if (!LIVE) {
    const signIn = await page.request.post(`${ORIGIN}/api/dev/login-as`, {
      headers: { 'X-Faz3a': '1' },
      data: { nickname: 'AmberIbis', admin: false },
    })
    if (!signIn.ok()) fail('The INP pass signs in through /dev/login-as: the API must run in dev (make dev).')
  }
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' })
  await page.locator('canvas.maplibregl-canvas').waitFor()
  await page.waitForTimeout(2000)

  const list = page.getByRole('region', { name: 'Pins in view' })
  const steps = [
    ['Open the ledger', () => page.getByRole('button', { name: /^Ledger/ }).tap()],
    ['Open the pins in view', () => page.getByRole('link', { name: 'Pins in view' }).tap()],
    ['Open a request', () => list.getByRole('listitem').first().getByRole('link').tap()],
    ['Close the request', () => page.getByRole('button', { name: 'Close' }).tap()],
    ['Open the composer', () => page.getByRole('link', { name: 'Post request' }).tap()],
    ...(LIVE
      ? []
      : [
          ['Type the need', () => page.getByLabel('What do you need?').pressSequentially('Flat tire near the roundabout', { delay: 80 })],
          ['Pick Medical', () => page.getByText('Medical', { exact: true }).tap()],
        ]),
    ['Close the composer', () => page.getByRole('button', { name: 'Close' }).tap()],
    ['Open the helper panel', () => page.getByRole('link', { name: /^Helper panel/ }).tap()],
    ['Close the helper panel', () => page.getByRole('button', { name: 'Close' }).tap()],
  ]
  const worst = []
  for (const [label, act] of steps) {
    const before = await page.evaluate(() => [...window.__interactions.keys()])
    await act()
    await page.waitForTimeout(SETTLE_MS)
    const ms = await page.evaluate(
      (known) => Math.max(0, ...[...window.__interactions].filter(([id]) => !known.includes(id)).map(([, d]) => d)),
      before,
    )
    worst.push({ label, ms })
  }
  const all = await page.evaluate(() => [...window.__interactions.values()])
  await context.close()
  return { inp: Math.max(0, ...all), interactions: all.length, worst }
}

if (!LIVE && !(await waitFor(API_READY, 1))) fail('The API is not answering on :8000. Start it first: make dev')

if (!LIVE && !process.argv.includes('--no-build')) {
  const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' })
  if (build.status !== 0) fail('The build failed.')
}

const preview = LIVE
  ? null
  : spawn(
      process.execPath,
      [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'],
      { cwd: ROOT, stdio: 'ignore' },
    )
let browser
try {
  if (!(await waitFor(ORIGIN, 20))) fail(LIVE ? `${ORIGIN} is not answering.` : `vite preview did not start on :${PORT}.`)
  try {
    browser = await chromium.launch({ channel: 'chromium', args: [`--remote-debugging-port=${DEBUG_PORT}`] })
  } catch (error) {
    fail(
      `Chromium did not start: ${String(error).split('\n')[0]}\n` +
        'If a shared library is missing (libasound.so.2 on WSL), install it once:\n' +
        '  sudo apt update && sudo apt install -y libasound2t64\n' +
        'If Chromium itself is missing: npx playwright install chromium',
    )
  }

  const runs = []
  for (let run = 1; run <= RUNS; run++) {
    const result = await lighthouse(`${ORIGIN}/`, {
      port: DEBUG_PORT,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance'],
    })
    if (!result) fail('Lighthouse returned no result.')
    const { lhr } = result
    mkdirSync(join(ROOT, 'perf-report'), { recursive: true })
    writeFileSync(join(ROOT, 'perf-report', `lighthouse-${run}.json`), JSON.stringify(lhr))
    if (lhr.runtimeError) fail(`Lighthouse: ${lhr.runtimeError.message}`)
    const scripts = lhr.audits['network-requests'].details.items.filter(
      (item) => item.resourceType === 'Script' && item.url.startsWith(ORIGIN) && !MAPLIBRE.test(item.url),
    )
    const jsBytes = scripts.reduce((sum, item) => sum + ((LIVE ? null : brotliBytes(item.url)) ?? item.transferSize), 0)
    const inp = await measureInp(browser)
    runs.push({
      js: jsBytes / 1024,
      lcp: lhr.audits['largest-contentful-paint'].numericValue,
      inp: inp.inp,
      inpSteps: inp.worst,
      tbt: lhr.audits['total-blocking-time'].numericValue,
      cls: lhr.audits['cumulative-layout-shift'].numericValue,
      lcpElement: lhr.audits['largest-contentful-paint-element']?.details?.items?.[0]?.items?.[0]?.node?.snippet,
      scripts: scripts.map((item) => new URL(item.url).pathname),
    })
    console.log(
      `run ${run}: LCP ${Math.round(runs.at(-1).lcp)} ms, INP ${Math.round(inp.inp)} ms (${inp.interactions} interactions of 16 ms or more), ` +
        `CLS ${runs.at(-1).cls.toFixed(3)}, JS ${runs.at(-1).js.toFixed(1)} KB, TBT ${Math.round(runs.at(-1).tbt)} ms`,
    )
  }

  mkdirSync(join(ROOT, 'perf-report'), { recursive: true })
  writeFileSync(join(ROOT, 'perf-report', 'runs.json'), JSON.stringify(runs, null, 2))

  console.log(`\nMedian of ${RUNS} Lighthouse runs (mobile, simulated slow 4G) on ${ORIGIN}/`)
  let missed = 0
  for (const budget of BUDGETS) {
    const value = median(runs.map((run) => run[budget.id]))
    const over = value > budget.max
    if (over) missed += 1
    const shown = budget.unit === 'KB' ? value.toFixed(1) : budget.unit === 'ms' ? Math.round(value) : value.toFixed(3)
    console.log(
      `  ${over ? 'OVER' : 'ok  '}  ${budget.label.padEnd(44)} ${`${shown} ${budget.unit}`.padStart(10)}   budget ${budget.max} ${budget.unit}`,
    )
  }
  const middle = runs.find((run) => run.inp === median(runs.map((r) => r.inp)))
  console.log(`  Slowest steps (median run): ${[...middle.inpSteps].sort((a, b) => b.ms - a.ms).slice(0, 3).map((step) => `${step.label} ${Math.round(step.ms)} ms`).join(', ')}`)
  console.log(`  Total Blocking Time, a diagnostic: ${Math.round(median(runs.map((run) => run.tbt)))} ms (WebGL on SwiftShader)`)
  if (missed) fail(`${missed} budget${missed === 1 ? '' : 's'} missed.`)
  console.log('\nEvery budget holds.')
} finally {
  await browser?.close()
  preview?.kill()
}
