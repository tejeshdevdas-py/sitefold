import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright-core'
import { sampleScan } from '../src/sampleScan.js'

const url = process.env.SITEFOLD_URL ?? new URL('../dist/Sitefold.html', import.meta.url).href
const browsers = []
const externalRequests = []
const pageErrors = []
const chromiumArgs =
  process.env.LIVE_RAW_HOST_TEST === '1' ? ['--disable-features=WebRtcHideLocalIpsWithMdns'] : []

try {
  const peerEngine = process.env.LIVE_PEER_CHANNEL === 'webkit' ? webkit : chromium
  browsers.push(
    await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', args: chromiumArgs }),
  )
  browsers.push(
    await peerEngine.launch({
      channel:
        peerEngine === webkit
          ? undefined
          : process.env.LIVE_PEER_CHANNEL || process.env.CHROME_CHANNEL || 'chrome',
      args: peerEngine === webkit ? undefined : chromiumArgs,
    }),
  )
  const a = await peer(browsers[0], 1280, true)
  const b = await peer(browsers[1], 390)
  const originalsA = await backup(a)
  const originalsB = await backup(b)

  await studio(a)
  await studio(b)
  await a.modal.getByRole('button', { name: 'Create invitation' }).click()
  const invitation = await downloaded(a, 'Share invitation file')
  await b.modal.getByRole('button', { name: 'Join with invitation' }).click()
  await b.modal.getByLabel('Choose invitation file', { exact: true }).setInputFiles(invitation)
  const reply = await downloaded(b, 'Share reply file')
  await a.modal.getByLabel('Choose reply file', { exact: true }).setInputFiles(reply)
  await Promise.all([connected(a), connected(b)])
  assert.ok(await b.modal.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth + 1))

  // The producer simulates the RoomPlan bridge. The preview and completed
  // scan still traverse the actual peer connection into the other browser.
  await captureWithPreview(a, b, 'Host survey / 屋根')
  await studio(b)
  await connected(b)
  await b.modal.getByRole('img', { name: 'Plan preview of Host survey / 屋根' }).waitFor()
  await close(b)
  assert.deepEqual((await backup(b)).floors, originalsB.floors)

  await studio(b)
  await b.modal.getByRole('button', { name: 'Review scan' }).click()
  await b.modal.getByRole('button', { name: 'Add to floor' }).waitFor()
  await b.modal.getByRole('button', { name: 'Add to floor' }).click()
  const acceptedB = await backup(b)
  const roomsB = acceptedB.floors[0].rooms
  assert.deepEqual(roomsB.slice(0, -1), originalsB.floors[0].rooms)
  assert.equal(roomsB.at(-1).name, 'Host survey / 屋根')
  assert.deepEqual(roomsB.at(-1).notes, [])
  assert.equal(roomsB.at(-1).items.length, 0)
  await b.page.getByRole('button', { name: 'Undo', exact: true }).click()
  assert.deepEqual((await backup(b)).floors, originalsB.floors)

  await studio(a)
  await a.modal.getByText('Delivered for review', { exact: true }).waitFor()
  await a.modal.getByText('No captures waiting', { exact: true }).waitFor()
  await studio(b)
  await connected(b)
  await b.modal.getByText('No captures waiting', { exact: true }).waitFor()
  await capture(b, 'Guest survey')
  await a.modal.getByRole('img', { name: 'Plan preview of Guest survey' }).waitFor()
  await a.modal.getByRole('button', { name: 'Review scan' }).click()
  await a.modal.getByRole('button', { name: 'Add to floor' }).click()
  const acceptedA = await backup(a)
  assert.deepEqual(acceptedA.floors[0].rooms.slice(0, -2), originalsA.floors[0].rooms)
  assert.equal(acceptedA.floors[0].rooms.at(-1).name, 'Guest survey')

  await studio(a)
  await studio(b)
  await a.modal.getByText('No captures waiting', { exact: true }).waitFor()
  await b.modal.getByText('No captures waiting', { exact: true }).waitFor()
  await a.modal.getByRole('button', { name: 'End live session' }).click()
  await b.modal
    .getByRole('status')
    .filter({ hasText: /^Disconnected$/ })
    .waitFor()
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(externalRequests, [])
  console.log('Live scan passed with two browser processes and HTTP(S) blocked.')
} finally {
  await Promise.all(browsers.map((browser) => browser.close()))
}

async function peer(browser, width, simulateLiDAR = false) {
  const context = await browser.newContext({ viewport: { width, height: 820 }, acceptDownloads: true })
  const page = await context.newPage()
  if (simulateLiDAR)
    await page.addInitScript(() => {
      globalThis.webkit = {
        messageHandlers: {
          sitefoldScan: {
            postMessage: (options) =>
              new Promise((resolve) => {
                globalThis.testScan = { options, resolve }
              }),
          },
        },
      }
    })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) externalRequests.push(request.url())
  })
  // Browser offline emulation also shuts down WebRTC. Blocking HTTP(S)
  // instead verifies independence from a server while keeping the LAN up.
  await context.route(/^https?:/, (route) => route.abort())
  await page.goto(url)
  await page.locator('.sf-board').waitFor()
  return { page, modal: page.locator('dialog[open]') }
}

async function studio({ page, modal }) {
  await page.locator('.sf-project > button').click()
  await page
    .locator('.sf-project')
    .getByRole('button', { name: /^Live scan/ })
    .click()
  await modal.getByRole('region', { name: 'Live scan connection' }).waitFor()
}

async function close({ modal }) {
  await modal.getByRole('button', { name: 'Close', exact: true }).click()
  await modal.waitFor({ state: 'hidden' })
}

async function connected({ modal }) {
  try {
    await modal
      .getByRole('status')
      .filter({ hasText: /^Connected$/ })
      .waitFor()
  } catch (error) {
    throw new Error(await modal.locator('.sf-live-control').innerText(), { cause: error })
  }
}

async function downloaded({ page, modal }, name, target = modal) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    target.getByRole('button', { name, exact: true }).click(),
  ])
  return download.path()
}

async function backup(peer) {
  await peer.page.getByRole('button', { name: 'Export', exact: true }).click()
  const file = await downloaded(peer, 'Project backup', peer.page)
  return JSON.parse(await readFile(file, 'utf8')).project
}

async function capture({ modal }, name) {
  await modal.getByRole('button', { name: 'Open room capture' }).click()
  await modal.locator('input[type=file]').setInputFiles({
    name: 'captured.sitefold-lidar.json',
    mimeType: 'application/json',
    buffer: Buffer.from(scanFixture(name)),
  })
  await addCapture(modal)
}

function scanFixture(name) {
  return JSON.stringify({
    ...sampleScan,
    name,
    walls: Array.from({ length: 28 }, () => sampleScan.walls).flat(),
    notes: [{ text: 'Private' }],
  })
}

async function captureWithPreview(a, b, name) {
  await a.modal.getByRole('button', { name: 'Open room capture' }).click()
  await a.modal.getByRole('button', { name: 'Scan with LiDAR' }).click()
  await a.page.waitForFunction(() =>
    /^[a-f0-9]{32}$/.test(globalThis.testScan?.options?.livePreviewToken),
  )
  await a.page.evaluate(() => {
    const token = testScan.options.livePreviewToken
    const event = {
      token,
      walls: [
        [0, 0, 3.25, 0],
        [3.25, 0, 3.25, 2.8],
      ],
    }
    window.dispatchEvent(new CustomEvent('sitefold-live-capture', { detail: event }))
  })
  const preview = b.modal.getByRole('img', { name: 'In-progress room walls' })
  await preview.waitFor()
  assert.equal(await preview.locator('line').count(), 2)
  assert.equal(await b.modal.getByRole('button', { name: 'Review scan' }).count(), 0)
  await a.page.evaluate(() => {
    const token = testScan.options.livePreviewToken
    window.dispatchEvent(new CustomEvent('sitefold-live-capture', { detail: { token, walls: null } }))
  })
  await preview.waitFor({ state: 'hidden' })
  await a.page.evaluate((scan) => testScan.resolve(scan), scanFixture(name))
  await preview.waitFor({ state: 'hidden' })
  assert.equal(await b.modal.getByRole('button', { name: 'Review scan' }).count(), 0)
  await close(b)
  await addCapture(a.modal)
}

async function addCapture(modal) {
  const fixtures = modal.getByLabel('Furniture and fixtures')
  await fixtures.uncheck()
  await modal.getByRole('button', { name: 'Add to floor' }).click()
  await modal.waitFor({ state: 'hidden' })
}
