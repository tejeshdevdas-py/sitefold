import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { sampleFloor } from '../src/sampleFloor.js'
import { packScans } from '../src/scanBundle.js'
import { readProject } from '../src/model.js'
import { area, bounds, rect, edges, pt } from '../src/geometry.js'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const url = new URL('../dist/Sitefold.html', import.meta.url).href
const errors = []
async function openPage(width) {
  const p = await browser.newPage({ viewport: { width, height: 844 }, acceptDownloads: true })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(e.message))
  return p
}
const btn = (r, name) => r.getByRole('button', { name, exact: true })
const click = (r, name) => btn(r, name).click()
const imported = (r, files) =>
  r.locator('input[type=file]').setInputFiles(
    files.map((raw, i) => ({
      name: 'room' + i + '.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(raw)),
    })),
  )
async function save(p, title, root = p) {
  const wait = p.waitForEvent('download')
  await click(root, title)
  return JSON.parse(await readFile(await (await wait).path(), 'utf8'))
}
async function project(p) {
  await click(p, 'Export')
  return readProject((await save(p, 'Project backup')).project)
}
function box(name, x = 0) {
  const points = rect(x, 0, 4, 3)
  return {
    format: 'sitefold-lidar',
    version: 1,
    units: 'm',
    name,
    floors: [points],
    objects: [],
    openings: [],
    walls: edges(points).map(([a, b]) => ({ a, b, height: 2.7, confidence: 'high' })),
  }
}
function door(x = 0) {
  return { a: pt(x, 1), b: pt(x, 2), type: 'door', confidence: 'high' }
}
try {
  const p = await openPage(1440)
  await p.goto(url)
  const before = await project(p)
  const dialog = p.locator('dialog[open]')
  const open = () => click(p.locator('.sf-drawer'), 'LiDAR capture')
  await open()
  await imported(dialog, [sampleFloor[0], sampleFloor[0]])
  await dialog.getByRole('alert').filter({ hasText: 'twice' }).waitFor()
  await imported(dialog, sampleFloor)
  await dialog.locator('.sf-merge-canvas svg').first().waitFor()
  assert.match(await dialog.locator('.sf-scan-metrics').textContent(), /66\.0 m²/)
  const bundle = await save(p, 'Save scans', dialog)
  assert.deepEqual(bundle, packScans(sampleFloor))
  await dialog.getByLabel('Floor name').fill('Main level')
  await dialog.getByLabel('Room name').fill('Bath')
  await dialog.getByLabel('Room type').selectOption('bathroom')
  await click(dialog, 'Merge floor')
  const after = await project(p)
  assert.deepEqual(after.floors.slice(0, 2), before.floors)
  const merged = after.floors.at(-1)
  assert.equal(merged.name, 'Main level')
  assert.equal(merged.rooms.length, 4)
  assert.equal(merged.rooms[1].name, 'Bath')
  assert.equal(merged.rooms[1].kind, 'bathroom')
  assert.equal(merged.rooms.flatMap((r) => r.openings).length, 7)
  assert.equal(merged.rooms.flatMap((r) => r.items).length, 13)
  assert.ok(Math.abs(merged.rooms.reduce((n, r) => n + area(r.points), 0) - 66) < 1e-6)
  await click(p, 'Undo')
  assert.deepEqual((await project(p)).floors, before.floors)
  await click(p, 'Redo')
  await p.locator('[aria-label=Saved]').waitFor()
  await p.reload()
  assert.deepEqual((await project(p)).floors, after.floors)
  await open()
  await imported(dialog, [bundle])
  await dialog.getByLabel('Furniture').uncheck()
  await dialog.getByLabel('Destination').selectOption('new')
  await dialog.getByLabel('Project name').fill('New survey')
  await click(dialog, 'Merge floor')
  const fresh = await project(p)
  assert.equal(fresh.floors.length, 1)
  assert.equal(fresh.floors[0].rooms.flatMap((r) => r.items).length, 0)
  await click(p, '3D view')
  await p.locator('.sf-scene canvas,.sf-scene-iso').waitFor()
  await click(p, 'Floor plan')
  console.log(
    'Passed independent multi-file import, bundle transfer, deduplication, 3D, undo, redo and reload',
  )

  const a = box('Hall'),
    b = box('Study')
  a.openings = [door(), door(4)]
  b.openings = [door()]
  await open()
  await imported(dialog, [a, b])
  await dialog.getByText('Layout 1 of 2').waitFor()
  assert.ok(await btn(dialog, 'Merge floor').isDisabled())
  await click(dialog, 'Next layout')
  await dialog.getByLabel('I checked the marked connections').check()
  await click(dialog, 'Previous layout')
  assert.ok(await btn(dialog, 'Merge floor').isDisabled())
  await click(dialog, 'Next layout')
  await dialog.getByLabel('I checked the marked connections').check()
  await click(dialog, 'Merge floor')
  const pair = (await project(p)).floors.at(-1)
  assert.equal(pair.rooms.length, 2)
  assert.equal(pair.rooms.flatMap((r) => r.openings).length, 2)
  await open()
  await imported(dialog, [b])
  await click(dialog, 'Align with other rooms')
  await click(dialog, 'Merge floor')
  const extended = (await project(p)).floors.at(-1)
  assert.equal(extended.rooms.length, 3)
  assert.deepEqual(extended.rooms.slice(0, 2), pair.rooms)
  await click(p, 'Undo')
  assert.deepEqual((await project(p)).floors.at(-1), pair)
  console.log('Passed ambiguous layout confirmation, extension of existing rooms and one-step undo')

  await open()
  await imported(dialog, [box('Quiet room'), box('Utility')])
  assert.ok(await btn(dialog, 'Merge floor').isDisabled())
  await click(dialog, 'Match walls')
  await dialog.getByLabel('Moving wall').selectOption('3')
  await dialog.getByLabel(/^Fixed wall/).selectOption('1')
  await dialog.getByLabel('Slide along wall').fill('120')
  await click(dialog, 'Apply match')
  await dialog.getByRole('alert').filter({ hasText: 'could not connect' }).waitFor()
  await dialog.getByLabel('Slide along wall').fill('0.2')
  await click(dialog, 'Apply match')
  await click(dialog, 'Merge floor')
  const contact = (await project(p)).floors.at(-1)
  assert.equal(contact.rooms.length, 2)
  const right = bounds(contact.rooms[1].points)
  assert.ok(Math.abs(right.x - 4) < 1e-6 && Math.abs(right.y - 0.2) < 1e-6)
  console.log('Passed unresolved room guard, blocked manual offset and corrected wall pairing')
  await p.close()

  const phone = await openPage(390)
  await phone.addInitScript(
    (data) => {
      window.webkit = {
        messageHandlers: { sitefoldScan: { postMessage: async () => JSON.stringify(data) } },
      }
    },
    packScans([box('First'), box('Second', 4.13), box('Third', 8.23)], true),
  )
  await phone.goto(url)
  await click(phone.locator('.sf-empty'), 'LiDAR capture')
  const floor = phone.locator('dialog[open]')
  await click(floor, 'Scan with LiDAR')
  await floor.getByText('Connected capture').waitFor()
  assert.ok(await floor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.match(await floor.locator('.sf-scan-metrics').textContent(), /36\.0 m²/)
  await click(floor, 'Merge floor')
  const current = (await project(phone)).floors[0]
  assert.equal(current.rooms.length, 3)
  assert.ok(Math.abs(bounds(current.rooms.flatMap((r) => r.points)).w - 12) < 1e-6)
  await click(phone, 'Undo')
  await phone.locator('.sf-empty').waitFor()
  await click(phone.locator('.sf-empty'), 'LiDAR capture')
  await click(floor, 'Try four room scans')
  await click(floor, 'Merge floor')
  assert.equal((await project(phone)).floors[0].rooms.length, 4)
  await click(phone, 'Undo')
  const incomplete = packScans(
    [box('First'), box('Second', 4.13), { ...box('Failed'), floors: [], walls: [] }],
    true,
  )
  await phone.evaluate((data) => {
    window.webkit.messageHandlers.sitefoldScan.postMessage = async () => JSON.stringify(data)
  }, incomplete)
  await click(phone.locator('.sf-empty'), 'LiDAR capture')
  await click(floor, 'Scan with LiDAR')
  assert.deepEqual(await save(phone, 'Save original capture', floor), incomplete)
  await click(floor, 'Review valid rooms (2)')
  await click(floor, 'Merge floor')
  assert.equal((await project(phone)).floors[0].rooms.length, 2)
  console.log('Passed recovery of a partial connected capture without losing the source readings')
  assert.deepEqual(errors, [])
  console.log('Passed simulated native three-room capture, phone layout, undo and sample floor')
} finally {
  await browser.close()
}
