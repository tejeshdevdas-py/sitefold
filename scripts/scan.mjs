import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { area } from '../src/geometry.js'
import { readProject } from '../src/model.js'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
async function run(width, height) {
  const mobile = width < 760
  const p = await browser.newPage({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push('Unexpected request ' + req.url())
  })
  p.setDefaultTimeout(7500)
  const button = (name, root = p) => root.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const send = async (name) => {
    const wait = p.waitForEvent('download')
    await click('Export')
    await click(name)
    return readFile(await (await wait).path(), 'utf8')
  }
  const lastFloor = async () =>
    readProject(JSON.parse(await send('Project backup')).project).floors.at(-1)
  await p.goto(new URL('../dist/Sitefold.html', import.meta.url).href)
  const board = p.locator('.sf-board')
  await board.waitFor()
  if (!mobile) {
    // Re-import a raster of the furnished example, using the two ends of
    // the outer 13.8 m wall as a calibration. No embedded geometry.
    const saved = p.waitForEvent('download')
    await click('Export')
    await click('Ground floor · PNG')
    const example = await readFile(await (await saved).path())
    await p.locator('.sf-project>button').click()
    await button('Scan or trace plan', p.locator('.sf-project')).click()
    await p.locator('.sf-cap input[type=file]').first().setInputFiles({
      name: 'residence.png',
      mimeType: 'image/png',
      buffer: example,
    })
    const image = p.locator('.sf-cap-plan > image')
    await image.waitFor()
    await p.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      ),
    )
    const box = await image.boundingBox()
    for (const x of [1.25, 15.05])
      await p.mouse.click(box.x + (x * box.width) / 16.3, box.y + (1.25 * box.height) / 10.9)
    await p.getByLabel('Distance (m)').fill('13.8')
    await click('Detect rooms')
    const scan = p.locator('.sf-detect-summary')
    await scan.waitFor()
    assert.match(await scan.textContent(), /7 of 7 rooms/)
    assert.match(await scan.textContent(), /7 doors/)
    assert.match(await scan.textContent(), /10 windows/)
    assert.match(await scan.textContent(), /1 passage/)
    await button('Add floor', p.locator('dialog[open]')).click()
    const restored = await lastFloor()
    const measured = restored.rooms.reduce((total, r) => total + area(r.points), 0)
    assert.ok(Math.abs(measured - 13.8 * 8.4) < 1.5)
    assert.ok(restored.rooms.some((r) => r.points.length === 6))
    console.log(
      'Passed furnished PNG reconstruction, seven rooms, eighteen openings, area',
      measured.toFixed(2),
    )
  }
  await p.locator('.sf-project>button').click()
  await button('Scan or trace plan', p.locator('.sf-project')).click()
  await click('Try a sample drawing')
  await click('Use 10 m reference')
  await click('Detect rooms')
  const summary = p.locator('.sf-detect-summary')
  await summary.waitFor()
  assert.match(await summary.textContent(), /60.0 m²/)
  assert.match(await summary.textContent(), /2 doors/)
  assert.match(await summary.textContent(), /2 windows/)
  if (mobile) await p.locator('dialog[open] button[aria-expanded]').first().click()
  await p.getByLabel('Room name', { exact: true }).fill('Garden lounge')
  if (!mobile) {
    await p.locator('.sf-detect-detail summary').click()
    const type = p.getByLabel('Opening 1 type')
    const initial = await type.inputValue()
    await type.selectOption('passage')
    assert.match(await summary.textContent(), /1 passage/)
    await type.selectOption(initial)
  }
  await p.getByLabel('Add starter furniture').check()
  await button('Add floor', p.locator('dialog[open]')).click()
  await board.getByText('Garden lounge', { exact: true }).waitFor()
  assert.equal(await board.locator('[data-opening]').count(), 4)
  assert.equal(await board.locator('image').count(), 0)
  const floor = await lastFloor()
  assert.ok(floor.underlay.hidden)
  assert.deepEqual(
    floor.rooms.map((r) => Math.round(area(r.points))),
    [36, 24],
  )
  assert.ok(floor.rooms.every((r) => r.items.length >= 2))
  const dxf = await send('Current floor · DXF')
  assert.match(dxf, /Garden lounge/)
  assert.match(dxf, /ENDSEC/)
  assert.ok(!dxf.includes('data:image'))
  const ifc = await send('All spaces · IFC')
  assert.match(ifc, /IFCSPACE\(/)
  assert.match(ifc, /Garden lounge/)
  assert.match(ifc, /IFCBUILDINGSTOREY/)
  assert.ok(!ifc.includes('data:image'))
  if (!mobile) {
    await p.locator('.sf-drawer').getByText('Garden lounge', { exact: true }).click()
    await p.getByLabel('Edit a wall').selectOption('1')
    await p.getByLabel('Wall offset').fill('0.10')
    await click('Move wall')
    const after = await lastFloor()
    assert.deepEqual(
      after.rooms.map((r) => Math.round(area(r.points) * 10)),
      [366, 234],
    )
    await click('Undo')
    const undo = await lastFloor()
    assert.deepEqual(undo.rooms, floor.rooms)
  }
  await click('3D view')
  await p.locator('.sf-scene canvas, .sf-scene-iso').waitFor()
  await click('Floor plan')
  assert.deepEqual(errors, [])
  await p.close()
  console.log('Passed', width, height, 'scan, furnishing, DXF and IFC downloads, and 3D view')
}
try {
  await run(1440, 900)
  await run(390, 844)
} finally {
  await browser.close()
}
