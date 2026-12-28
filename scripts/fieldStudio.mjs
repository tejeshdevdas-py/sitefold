import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readProject } from '../src/model.js'
const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const url = new URL('../dist/Sitefold.html', import.meta.url).href
try {
  for (const width of [1340, 375]) {
    const p = await browser.newPage({ viewport: { width, height: 846 }, acceptDownloads: true })
    p.setDefaultTimeout(7500)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (req) => {
      if (/^https?:/.test(req.url())) errors.push(req.url())
    })
    await p.context().setOffline(true)
    await p.goto(url)
    await p.locator('.sf-board').waitFor()
    const modal = p.locator('dialog[open]')
    const click = (name, root = modal) => root.getByRole('button', { name, exact: true }).click()
    const save = async (name, root = modal) => {
      const d = p.waitForEvent('download')
      await click(name, root)
      return readFile(await (await d).path(), 'utf8')
    }
    const backup = async () => {
      await click('Export', p)
      return readProject(JSON.parse(await save('Project backup', p)).project)
    }
    const initial = await backup()
    const open = async () => {
      await p.locator('.sf-project>button').click()
      await click('Project studio', p.locator('.sf-project'))
      await modal.locator('.fs-studio').waitFor()
    }
    const check = async (key) => {
      await p.evaluate(() => document.fonts.ready)
      if (process.env.STUDIO_SHOTS)
        await p.screenshot({ path: process.env.STUDIO_SHOTS + '/' + key + width + '.png' })
      assert.ok(await modal.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), key + ' overflow')
    }
    await open()
    await modal.getByLabel('Visit name').fill('Before work')
    await click('Save current layout')
    await modal.getByText('100.0% of target walls present').waitFor()
    await check('progress')
    await click('Links')
    await modal.getByLabel('Destination').selectOption({ index: 1 })
    await check('links')
    await click('Team')
    const invite = readProject(JSON.parse(await save('Download field copy')).project)
    assert.equal(invite.floors.length, 1)
    assert.equal(invite.address, '')
    assert.ok(invite.floors[0].rooms.every((r) => !r.notes.length))
    const changes = JSON.parse(await save('Export my changes'))
    changes.rooms[0].height = 3.08
    changes.rooms[0].finish = 'walnut'
    await modal.locator('input[type=file]').setInputFiles({
      name: 'survey.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(changes)),
    })
    await modal.locator('.fs-choice summary').first().click()
    await modal.getByText('Oak → Walnut').waitFor()
    await click('Merge reviewed changes')
    assert.equal((await backup()).floors[0].rooms[0].height, 3.08)
    await click('Undo', p)
    await open()
    for (const tab of ['Sunlight', 'Clearance', 'Cut list']) {
      await click(tab)
      await modal.locator('.fs-metrics').waitFor()
      await check(tab.replace(' ', ''))
    }
    const csv = await save('Export cutting list')
    assert.match(csv, /Stock X mm/)
    await click('Inspect')
    const buffer = await p.screenshot()
    await modal
      .locator('input[type=file]')
      .setInputFiles({ name: 'pattern.png', mimeType: 'image/png', buffer })
    await modal.getByLabel('Observation').fill('Check finish')
    await click('Save observation and photo')
    const note = (await backup()).floors[0].rooms[0].notes.at(-1)
    assert.equal(note.text, 'Check finish')
    assert.ok(note.photo.startsWith('data:image/jpeg'))
    await click('Undo', p)
    await open()
    await click('Design')
    await click('Suggest layouts')
    await modal.locator('figcaption').filter({ hasText: 'Layout 1' }).waitFor()
    await check('design')
    await click('Use walnut flooring')
    await click('Preview change')
    await click('Apply preview')
    assert.equal((await backup()).floors[0].rooms[0].finish, 'walnut')
    await click('Undo', p)
    await p.locator('[aria-label="Saved"]').waitFor({ state: 'attached' })
    await p.reload()
    await p.locator('.sf-board').waitFor()
    const saved = await backup()
    assert.equal(saved.floors[0].surveys[0].name, 'Before work')
    assert.deepEqual(saved.floors[0].rooms, initial.floors[0].rooms)
    await open()
    await click('Verify')
    await modal.getByLabel(/Wall 1 field measurement/).fill('5.6')
    const readings = await save('Export CSV')
    assert.ok(readings.includes('5.6'))
    await modal
      .locator('input[type=file]')
      .setInputFiles({ name: 'site.csv', mimeType: 'text/csv', buffer: Buffer.from(readings) })
    await check('verify')
    await click('Done')
    await open()
    await click('Drawings')
    await click('Sections')
    assert.match(await save('Download SVG'), /<svg/)
    assert.deepEqual(errors, [])
    await p.close()
    console.log(
      'Verified offline surveys, team merge, daylight, clearance, cuts, photo note, design, undo and reload at',
      width,
    )
  }
} finally {
  await browser.close()
}
