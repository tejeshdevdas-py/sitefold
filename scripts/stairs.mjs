import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { area, bounds, rect } from '../src/geometry.js'
import { readProject } from '../src/model.js'
import { buildingModel } from '../src/building.js'

const url = new URL('../dist/Sitefold.html', import.meta.url).href
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const errors = []
async function editor(width) {
  const p = await browser.newPage({ viewport: { width, height: 844 }, acceptDownloads: true })
  p.on('pageerror', (err) => errors.push(err.message))
  p.setDefaultTimeout(22000)
  const dialog = p.locator('dialog[open]')
  const btn = (name, root = p) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => btn(name, root).click()
  const menu = async (name) => {
    const project = p.locator('.sf-project')
    await project.locator('> button').click()
    await click(name, project)
  }
  const file = async (name) => {
    const saved = p.waitForEvent('download')
    await click(name)
    const f = await saved
    return readFile(await f.path())
  }
  const backup = async () => {
    await click('Export')
    return readProject(JSON.parse(await file('Project backup')).project)
  }
  await p.goto(url)
  await p.locator('.sf-board').waitFor()
  return { p, dialog, btn, click, menu, file, backup }
}

try {
  const { p, dialog, btn, click, menu, file, backup } = await editor(1400)
  const original = await backup()
  await menu('Align by stairs')
  await dialog.locator('.sf-stair-review').waitFor()
  assert.ok(await btn('Align and build').isDisabled())
  await click('Try three floors')
  assert.match(await dialog.locator('.sf-stair-caption').textContent(), /15 rooms2 flights/)
  await click('Overlay')
  await dialog.getByLabel('Overlaid floor outlines and stair positions').waitFor()
  await click('Next placement')
  assert.match(await dialog.locator('.sf-stair-warn').textContent(), /opposite/)
  await click('Previous placement')
  await click('Stack')
  await click('Align and build')
  await p.locator('.sf-building').waitFor()
  assert.equal(await btn('Stacked').getAttribute('aria-pressed'), 'true')
  const built = await backup()
  assert.equal(built.name, 'Juniper House')
  assert.deepEqual(
    buildingModel(built.floors).levels.map((l) => l.stairs.length),
    [1, 1, 0],
  )
  for (const f of built.floors) {
    assert.ok(Math.abs(f.rooms.reduce((n, r) => n + area(r.points), 0) - 86.4) < 1e-6)
    assert.ok(Math.abs(bounds(f.rooms.flatMap((r) => r.points)).x) < 1e-6)
  }
  await click('Undo')
  const raw = await backup()
  assert.deepEqual(raw.floors[0], built.floors[0])
  assert.deepEqual(
    buildingModel(raw.floors).levels.map((l) => l.stairs.length),
    [0, 0, 0],
  )
  await click('Redo')
  assert.deepEqual((await backup()).floors, built.floors)
  if (await btn('Roof').count()) {
    await click('Roof')
    assert.equal(await btn('Roof').getAttribute('aria-pressed'), 'true')
  }
  await click('Exploded')
  await click('Isolate floor')
  await click('Export GLB')
  await dialog.getByLabel(/Include a flat roof/).uncheck()
  const glb = await file('Download GLB')
  const model = await new GLTFLoader().parseAsync(Uint8Array.from(glb).buffer, '')
  assert.deepEqual(
    model.scene.children.map((n) => n.position.y),
    [0, 3, 5.8],
  )
  assert.equal(model.scene.getObjectByName('roof'), undefined)
  assert.deepEqual(
    model.scene.children.map((l) => l.children.some((c) => c.name.startsWith('Stair_flight'))),
    [true, true, false],
  )
  await p.locator('[aria-label="Saved"]').waitFor()
  await p.reload()
  await p.locator('.sf-board').waitFor()
  assert.deepEqual((await backup()).floors, built.floors)
  await menu('Willow Residence')
  await p.locator('.sf-project > button').filter({ hasText: 'Willow Residence' }).waitFor()
  assert.deepEqual((await backup()).floors, original.floors)
  console.log(
    'Passed three-floor preview, rotations, undo/redo, separate example, storage, and reloading a full GLB while isolated.',
  )
  await p.close()

  const mobile = await editor(390)
  const scan = async (name, angle, destination) => {
    await mobile.menu('LiDAR capture')
    const source = {
      format: 'sitefold-lidar',
      version: 1,
      units: 'm',
      name,
      floors: [rect(0, 0, 6, 6)],
      walls: [],
      openings: [],
      objects: [{ type: 'stairs', x: 3, y: 3, angle, w: 3.3, d: 1, confidence: 'high' }],
    }
    await mobile.dialog
      .locator('input[type=file]')
      .setInputFiles({
        name: name + '.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(source)),
      })
    await mobile.dialog.getByLabel('Destination').selectOption(destination)
    await mobile.click(destination === 'new' ? 'Create project' : 'Add new floor')
  }
  await scan('Lobby', 0, 'new')
  await mobile.p.locator('.sf-project>button').filter({ hasText: 'Lobby' }).waitFor()
  await scan('Landing', 90, 'level')
  await mobile.dialog.locator('.sf-stair-review').waitFor()
  assert.ok(await mobile.dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.ok(await mobile.btn('Align and build').isDisabled())
  await mobile.click('Confirm this placement')
  await mobile.click('Align and build')
  await mobile.p.locator('.sf-building').waitFor()
  const joined = await mobile.backup()
  assert.equal(buildingModel(joined.floors).levels[0].stairs.length, 1)
  await mobile.click('Undo')
  assert.equal(buildingModel((await mobile.backup()).floors).levels[0].stairs.length, 0)
  await mobile.click('Redo')
  await mobile.click('Export')
  await mobile.click('3D building · GLB')
  const mobileGLB = await mobile.file('Download GLB')
  const closed = await new GLTFLoader().parseAsync(Uint8Array.from(mobileGLB).buffer, '')
  assert.ok(closed.scene.getObjectByName('roof'))
  assert.deepEqual(errors, [])
  console.log(
    'Passed automatic staircase review of sequential LiDAR imports, ambiguity guard, mobile layout, undo and roof export.',
  )
} finally {
  await browser.close()
}
