import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { readProject } from '../src/model.js'
import { sampleScan } from '../src/sampleScan.js'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const url = new URL('../dist/Sitefold.html', import.meta.url).href
const errors = []
const button = (root, name) => root.getByRole('button', { name, exact: true })
const click = (root, name) => button(root, name).click()
const uploaded = (root, data) =>
  root.locator('input[type=file]').setInputFiles({
    name: 'studio.sitefold-lidar.json',
    mimeType: 'application/json',
    buffer: Buffer.from(data),
  })
async function downloaded(p, action) {
  const download = p.waitForEvent('download')
  await action()
  return readFile(await (await download).path(), 'utf8')
}
async function backup(p) {
  await click(p, 'Export')
  return readProject(JSON.parse(await downloaded(p, () => click(p, 'Project backup'))).project)
}
async function makePage(width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, acceptDownloads: true })
  page.setDefaultTimeout(11000)
  page.on('pageerror', (e) => errors.push(e.message))
  return page
}
try {
  const p = await makePage(1340)
  await p.goto(url)
  const before = await backup(p)
  const modal = p.locator('dialog[open]')
  await click(p.locator('.sf-drawer'), 'LiDAR capture')
  assert.equal(await button(modal, 'Scan with LiDAR').count(), 0)
  assert.equal(await button(modal, 'Scan with camera').count(), 0)
  await uploaded(modal, 'not a scan')
  await modal.getByRole('alert').filter({ hasText: 'Unreadable' }).waitFor()
  await uploaded(modal, ' '.repeat(2 * 1024 * 1024 + 1))
  await modal.getByRole('alert').filter({ hasText: '2 MB' }).waitFor()
  await uploaded(modal, JSON.stringify({ ...sampleScan, floors: [], walls: [] }))
  await modal.getByRole('alert').filter({ hasText: 'closed loop' }).waitFor()
  await click(modal, 'Try a sample scan')
  assert.match(await modal.locator('.sf-scan-metrics').textContent(), /20\.4 m²/)
  assert.match(await modal.locator('.sf-scan-warnings').textContent(), /low-confidence/)
  assert.equal(
    await modal.locator('.sf-scan-plan title').filter({ hasText: 'low confidence' }).count(),
    1,
  )
  await modal.getByLabel('Room name').fill('Studio west')
  const json = await downloaded(p, () => click(modal, 'Save scan'))
  assert.deepEqual(JSON.parse(json), { ...sampleScan, name: 'Studio west' })
  await click(modal, 'Back')
  await uploaded(modal, json)
  await modal.getByLabel('Room type').selectOption('office')
  await modal.getByLabel('Furniture and fixtures').uncheck()
  assert.equal(await modal.locator('.sf-scan-warnings').count(), 0)
  await click(modal, 'Add to floor')
  const updated = await backup(p)
  const room = updated.floors[0].rooms.pop()
  assert.deepEqual(updated.floors, before.floors)
  assert.equal(room.kind, 'office')
  assert.equal(room.items.length, 0)
  assert.equal(room.openings.length, 3)
  assert.equal(room.name, 'Studio west')
  await click(p, 'Undo')
  assert.deepEqual((await backup(p)).floors, before.floors)
  await click(p, 'Redo')
  assert.deepEqual((await backup(p)).floors[0].rooms.at(-1), room)
  await p.locator('[aria-label="Saved"]').waitFor()
  await p.reload()
  assert.deepEqual((await backup(p)).floors[0].rooms.at(-1), room)
  await p.keyboard.press('Control+k')
  await p.getByRole('combobox').fill('LiDAR')
  await p.keyboard.press('Enter')
  await uploaded(modal, json)
  await modal.getByLabel('Destination').selectOption('level')
  await click(modal, 'Add new floor')
  const level = (await backup(p)).floors[2]
  assert.equal(level.rooms[0].items.length, 4)
  await click(p, 'Undo')
  assert.equal((await backup(p)).floors.length, 2)
  await p.close()
  console.log(
    'Passed invalid scans, scan transfer, furniture filter, floor placement, backup, undo, redo and reload',
  )

  // Simulate WKScriptMessageHandlerWithReply. Actual camera capture requires hardware.
  const m = await makePage(390)
  await m.addInitScript((scan) => {
    const replies = ['denied', 'cancel', 'scan', 'scan']
    window.webkit = {
      messageHandlers: {
        sitefoldScan: {
          postMessage: async () => {
            const action = replies.shift()
            if (action === 'denied') throw Error('Camera access is off.')
            return action === 'cancel' ? null : JSON.stringify(scan)
          },
        },
        sitefoldShare: {
          postMessage: async (body) => {
            window.shared = body
            return true
          },
        },
      },
    }
  }, sampleScan)
  await m.goto(url)
  const review = m.locator('dialog[open]')
  await click(m.locator('.sf-empty'), 'LiDAR capture')
  await click(review, 'Scan with LiDAR')
  await review.getByRole('alert').filter({ hasText: 'Camera access is off' }).waitFor()
  await click(review, 'Scan with LiDAR')
  await review.getByRole('alert').waitFor({ state: 'hidden' })
  await click(review, 'Scan with LiDAR')
  await review.locator('.sf-scan-plan').waitFor()
  assert.ok(await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  m.once('dialog', (d) => d.dismiss())
  await click(review, 'Back')
  await click(review, 'Save scan')
  await m.waitForFunction(() => window.shared?.name.endsWith('.sitefold-lidar.json'))
  const received = await m.evaluate(() => window.shared)
  assert.deepEqual(JSON.parse(Buffer.from(received.base64, 'base64').toString('utf8')), sampleScan)
  await review.getByLabel('Doors, windows and passages').uncheck()
  await review.getByLabel('Destination').selectOption('new')
  await click(review, 'Create project')
  await m.locator('.sf-project>button').filter({ hasText: 'Studio' }).waitFor()
  await click(m, 'Export')
  await click(m, 'Project backup')
  await m.waitForFunction(() => window.shared?.name.endsWith('.sitefold'))
  const model = JSON.parse(
    Buffer.from(await m.evaluate(() => window.shared.base64), 'base64').toString('utf8'),
  )
  const saved = readProject(model.project).floors[0].rooms[0]
  assert.equal(saved.items.length, 4)
  assert.equal(saved.openings.length, 0)
  assert.equal(saved.height, 2.65)
  assert.deepEqual(errors, [])
  console.log(
    'Passed simulated iOS bridge, permission errors, cancellation, discard protection, mobile layout and native export',
  )
  await m.close()

  const phone = await makePage(375)
  await phone.context().setOffline(true)
  phone.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url())
  })
  const camera = {
    ...sampleScan,
    objects: [],
    camera: {
      method: 'motion',
      heightMeasured: false,
      guided: false,
      scaled: true,
      referenceWall: 0,
      referenceLength: 5.4,
      residual: 0.012,
    },
  }
  await phone.addInitScript((scan) => {
    let attempts = 0
    window.webkit = {
      messageHandlers: {
        sitefoldScan: {
          postMessage: async () => {
            throw Error('No LiDAR sensor.')
          },
        },
        sitefoldRenovationAR: {
          postMessage: async (body) => {
            window.preview = JSON.parse(body)
            return true
          },
        },
        sitefoldCameraRoom: {
          postMessage: async () => {
            attempts++
            if (window.walkThrough)
              return JSON.stringify({
                format: 'sitefold-lidar-floor',
                version: 1,
                sharedFrame: true,
                scans: [
                  { ...scan, name: 'Extra reading', storey: 0, elevation: 0 },
                  ...[0, 1, 2].map((storey) => ({ ...scan, storey, elevation: storey * 3.25 })),
                ],
              })
            if (attempts === 1) throw Error('Camera permission denied.')
            return attempts === 2 ? null : JSON.stringify(scan)
          },
        },
      },
    }
  }, camera)
  await phone.goto(url)
  const sheet = phone.locator('dialog[open]')
  await click(phone.locator('.sf-empty'), 'Room capture')
  assert.ok(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await click(sheet, 'Scan with LiDAR')
  await sheet.getByRole('alert').filter({ hasText: 'No LiDAR' }).waitFor()
  await click(sheet, 'Scan with camera')
  await sheet.getByRole('alert').filter({ hasText: 'Camera permission denied' }).waitFor()
  await click(sheet, 'Scan with camera')
  await sheet.getByRole('alert').waitFor({ state: 'hidden' })
  await click(sheet, 'Scan with camera')
  await sheet.getByText('Camera scan', { exact: true }).waitFor()
  assert.ok(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.match(await sheet.locator('.sf-scan-calibration').textContent(), /5\.40 m.*1\.2 cm/)
  assert.match(await sheet.locator('.sf-scan-metrics').textContent(), /Default height.*2\.70 m/)
  assert.equal(await sheet.getByLabel('Furniture and fixtures').count(), 0)
  assert.deepEqual(JSON.parse(await downloaded(phone, () => click(sheet, 'Save scan'))), camera)
  phone.once('dialog', (d) => d.dismiss())
  await click(sheet, 'Back')
  await click(sheet, 'Add to floor')
  const savedRoom = (await backup(phone)).floors[0].rooms[0]
  assert.deepEqual(savedRoom.camera, camera.camera)
  assert.equal(savedRoom.openings.length, 3)
  await click(phone, 'Undo')
  await phone.locator('.sf-empty').waitFor()
  await click(phone, 'Redo')
  await phone.locator('[aria-label="Saved"]').waitFor({ state: 'attached' })
  await phone.reload()
  assert.deepEqual((await backup(phone)).floors[0].rooms[0], savedRoom)
  await phone.locator('.sf-project>button').click()
  await click(phone.locator('.sf-project'), 'Project studio')
  await click(sheet, 'Design')
  await click(sheet, 'Use walnut flooring')
  await click(sheet, 'Preview change')
  await click(sheet, 'Preview in AR')
  const preview = await phone.evaluate(() => window.preview)
  assert.equal(preview.current.finish, 'walnut')
  assert.equal(preview.baseline.room.finish, 'oak')
  assert.ok(!JSON.stringify(preview).includes('notes'))
  await phone.keyboard.press('Escape')
  await phone.evaluate(() => {
    window.walkThrough = true
  })
  await phone.locator('.sf-project>button').click()
  await click(phone.locator('.sf-project'), 'Room capture')
  await click(sheet, 'Scan with camera')
  await sheet.getByRole('alert').filter({ hasText: 'Overlapping' }).waitFor()
  await sheet.getByText(/Review individual rooms ·/).click()
  const raw = JSON.parse(await downloaded(phone, () => click(sheet, 'Save original capture')))
  assert.equal(raw.scans.length, 4)
  await sheet.getByLabel(/Extra reading/).uncheck()
  await sheet.getByLabel(/I checked all levels/).check()
  await click(sheet, 'Open building in 3D')
  await phone.locator('.sf-project>button').filter({ hasText: 'Building survey' }).waitFor()
  const multi = await backup(phone)
  assert.equal(multi.floors.length, 3)
  assert.equal(multi.floors[1].rise, 3.25)
  assert.deepEqual(errors, [])
  console.log(
    'Passed offline camera-only capture handoff, scale review, missing height, save, undo and reload',
  )
} finally {
  await browser.close()
}
