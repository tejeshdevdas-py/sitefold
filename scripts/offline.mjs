import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { chromium } from 'playwright-core'

const folder = new URL('../dist/', import.meta.url)
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
}
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  if (!/^\/sitefold\/[a-zA-Z0-9._-]*$/.test(path)) return res.writeHead(404).end()
  const file = path.slice(10) || 'index.html'
  try {
    const body = await readFile(new URL(file, folder))
    // Let the editor render before registration finishes, as on a cold host.
    if (file === 'sw.js') await delay(350)
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'text/plain' }).end(body)
  } catch {
    res.writeHead(404).end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
try {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const errors = []
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('http://127.0.0.1:' + server.address().port + '/sitefold/')
  await page.locator('.sf-board').waitFor()
  // The polling predicate must be synchronous. A Promise is truthy even
  // when its eventual value is false. Read the cache after activation.
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  const cached = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys())[0])
    return {
      worker: navigator.serviceWorker.controller.scriptURL,
      assets: (await cache.keys()).map((r) => new URL(r.url).pathname),
      hasDocument: !!(await cache.match(location.href)),
    }
  })
  assert.ok(cached.hasDocument)
  assert.ok(cached.assets.some((path) => path.includes('/Scene-')))
  assert.ok(cached.assets.some((path) => path.includes('/cad-')))
  for (const component of [
    'Building',
    'Compare',
    'PlanReview',
    'Lidar',
    'Exterior',
    'Photogrammetry',
    'buildingExport',
  ]) {
    assert.ok(cached.assets.some((path) => path.includes('/' + component + '-')))
  }
  console.log('Controller and cache ready', cached)
  const initial = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((a) => a.name.endsWith('.js'))
      .map((a) => a.name),
  )
  assert.ok(!initial.some((name) => name.includes('Scene-')))
  assert.ok(!initial.some((name) => name.includes('cad-')))
  // Stop the actual server. This tests CacheStorage without depending on
  // how a specific version of Chromium emulates a network disconnection.
  const stopped = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await stopped
  // First request the deferred scene while still on the original page.
  await page.getByRole('button', { name: '3D view', exact: true }).click()
  await page.locator('.sf-scene canvas, .sf-scene-iso').waitFor()
  console.log('Passed offline first-visit module load')
  await page.getByRole('button', { name: 'Floor plan', exact: true }).click()
  await page.locator('.sf-drawer').getByRole('button', { name: 'LiDAR capture' }).click()
  await page.getByRole('button', { name: 'Try a sample scan' }).click()
  await page.locator('.sf-scan-plan').waitFor()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'Try four room scans' }).click()
  await page.locator('.sf-merge-canvas svg').first().waitFor()
  assert.match(await page.locator('.sf-scan-metrics').textContent(), /66\.0 m²/)
  await page.keyboard.press('Escape')
  console.log('Passed offline single room and merged LiDAR review')
  const response = await page.reload()
  assert.ok(response.fromServiceWorker(), 'offline navigation came from the worker')
  await page.locator('.sf-board').waitFor()
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Current floor · DXF' }).click()
  assert.match(await readFile(await (await saved).path(), 'utf8'), /ENDSEC/)
  console.log('Passed deferred CAD export with the server offline')
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.getByRole('slider', { name: 'Before and after divider' }).waitFor()
  await page.getByRole('button', { name: 'Floor plan', exact: true }).click()
  await page.locator('.sf-drawer').getByRole('button', { name: 'Plan review' }).click()
  await page.getByRole('button', { name: 'Close plan review' }).click()
  await page.getByRole('button', { name: '3D view', exact: true }).click()
  await page.locator('.sf-scene canvas, .sf-scene-iso').waitFor()
  await page.getByRole('button', { name: 'Building', exact: true }).click()
  await page.getByLabel('Building floor').waitFor()
  console.log('Passed offline comparison, plan review and building view')
  await page.getByRole('button', { name: 'Estimate', exact: true }).click()
  await page.locator('.sf-est-grand').waitFor()
  await page.getByRole('button', { name: 'Floor plan', exact: true }).click()
  const second = await ctx.newPage()
  second.setDefaultTimeout(4500)
  assert.ok((await second.goto(page.url())).fromServiceWorker())
  await second.locator('.sf-board').waitFor()
  async function rename(p, name) {
    await p.locator('.sf-project>button').click()
    await p.getByRole('button', { name: 'Project details' }).click()
    await p.getByLabel('Project name').fill(name)
    await p.getByRole('button', { name: 'Save changes' }).click()
    await p.locator('.sf-project>button').filter({ hasText: name }).waitFor()
  }
  await rename(page, 'Stored')
  await rename(second, 'Unsaved')
  await second.locator('.sf-storage-alert').waitFor()
  await page.reload()
  await page.locator('.sf-project>button').filter({ hasText: 'Stored' }).waitFor()
  console.log('Passed concurrent edit guard')
  const limited = await ctx.newPage()
  await limited.setViewportSize({ width: 320, height: 568 })
  await limited.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }))
  await limited.goto(page.url())
  await limited.getByRole('button', { name: 'Download backup' }).waitFor()
  console.log('Passed blocked local storage at phone width')
  assert.deepEqual(errors, [])
  console.log('Passed offline reload, deferred 3D module and estimate from a subdirectory')
} finally {
  await browser.close()
  if (server.listening) server.close()
}
