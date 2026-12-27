// The generated portable edition runs in a fresh browser profile with no network.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const errors = []
async function check(width, height) {
  const mobile = width < 760
  const p = await browser.newPage({
    viewport: { width, height },
    hasTouch: mobile,
    isMobile: mobile,
    acceptDownloads: true,
  })
  p.setDefaultTimeout(5000)
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  p.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push('Unexpected request ' + req.url())
  })
  const button = (name, root = p) => root.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const pick = async (name) => {
    await click('Export')
    await click(name)
  }
  const send = async (name) => {
    const wait = p.waitForEvent('download')
    await pick(name)
    return readFile(await (await wait).path())
  }
  const board = p.locator('.sf-board')
  const dialog = p.locator('dialog[open]')
  const point = async (x, y) =>
    board.evaluate(
      (e, [x, y]) => {
        const q = new DOMPoint(x, y).matrixTransform(e.getScreenCTM())
        return [q.x, q.y]
      },
      [x, y],
    )
  const draw = async (x, y) => p.mouse.click(...(await point(x, y)))
  await p.goto(new URL('../dist/Sitefold.html', import.meta.url).href)
  await board.waitFor()
  await p.evaluate(() => document.fonts.ready)
  assert.equal(await board.locator('.sf-polygon').count(), 7)
  const fit = await board.evaluate((e) => {
    const bar = document.querySelector('.sf-tools').getBoundingClientRect()
    return [...e.querySelectorAll('text')].every((node) => {
      const r = node.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && r.top > bar.bottom
    })
  })
  assert.ok(fit, 'Floor labels remain on screen and outside the toolbar at ' + width)
  if (mobile) {
    await click('Rooms and floor settings')
    await click('ft')
    await click('Close sidebar')
    assert.match(await board.textContent(), /ft²/)
    await click('Rooms and floor settings')
    await click('m')
    await click('Close sidebar')
  }
  await click('Measure (M)')
  await draw(1, 1)
  await draw(3, 1)
  await board.locator('[data-dim]').waitFor()
  await click('Undo')
  assert.equal(await board.locator('[data-dim]').count(), 0)
  await click('Redo')
  assert.equal(await board.locator('[data-dim]').count(), 1)
  await click('Undo')
  const svg = (await send('Ground floor · SVG')).toString()
  assert.match(svg, /Living Room/)
  assert.doesNotMatch(svg, /data-dim/)
  const png = await send('Ground floor · PNG')
  assert.equal(png.readUInt32BE(16), 3000)
  await pick('Site report · PDF')
  assert.equal(await p.locator('.sf-report tbody tr').count(), 11)
  if (!mobile) {
    const pdf = await p.pdf({ format: 'A4', printBackground: true })
    assert.equal(pdf.toString('ascii', 0, 4), '%PDF')
    assert.ok(pdf.length > 12000)
  }
  await click('Close')
  await p.locator('.sf-project>button').click()
  await click('New project')
  await dialog.getByLabel('Project name').fill('Test House')
  await click('Create project')
  await button('Add room', p.locator('.sf-empty')).click()
  await button('Measure walls', dialog).click()
  for (const n of [5, 3, 5]) {
    await dialog.getByLabel('Length (m)').fill(String(n))
    await click('Add wall')
  }
  await click('Close room')
  await dialog.getByLabel('Room name').fill('Lounge')
  await button('Add room', dialog).click()
  assert.match(await board.textContent(), /15.0 m²/)
  await click('Place door (D)')
  await draw(3, 0)
  assert.equal(await board.locator('[data-opening]').count(), 1)
  await click('Place window')
  await draw(0, 1.4)
  assert.equal(await board.locator('[data-opening]').count(), 2)
  await click('Add furniture (F)')
  await button('Sofa', dialog).click()
  await draw(1.7, 2)
  await board.locator('[data-item]').waitFor()
  if (!mobile) {
    await click('Rotate 90°')
    await click('Lounge')
    await p.locator('.sf-inspector').getByLabel('Width').fill('6')
    await p.keyboard.press('Enter')
    assert.match(await board.textContent(), /18.0 m²/)
  }
  await click('Pin field note (N)')
  await draw(1, 1)
  await dialog.getByLabel('Title').fill('Check window frame')
  await click('Save note')
  await click('Field notes')
  await p.getByText('Check window frame', { exact: true }).waitFor()
  await click('Estimate')
  await p.locator('.sf-est').waitFor()
  const file = JSON.parse((await send('Project backup')).toString())
  const r = file.project.floors[0].rooms[0]
  assert.equal(r.notes.length, 1)
  assert.equal(r.items.length, 1)
  assert.equal(r.openings.length, 2)
  assert.equal(r.items[0].angle, mobile ? 0 : 90)
  await p.reload()
  await p.locator('.sf-project>button').filter({ hasText: 'Test House' }).waitFor()
  await board.locator('[data-note]').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Passed',
    width,
    height,
    'portable project, plan, measured walls, openings, furniture, note, exports and reload',
  )
  await p.close()
}
try {
  await check(1440, 900)
  await check(390, 844)
} finally {
  await browser.close()
}
