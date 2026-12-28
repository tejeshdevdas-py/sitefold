import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { roomFixture, uniformFixture } from './removalFixture.mjs'
import { readProject } from '../src/model.js'
import { isStationaryFixture } from '../src/proposals.js'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const url = process.argv[2]
  ? pathToFileURL(resolve(process.argv[2])).href
  : new URL('../dist/Sitefold.html', import.meta.url).href
const scene = roomFixture()

async function encode(page, { width, height, data }, name) {
  const base64 = await page.evaluate(
    ({ width, height, data }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      canvas
        .getContext('2d')
        .putImageData(new ImageData(Uint8ClampedArray.from(data), width, height), 0, 0)
      return canvas.toDataURL('image/png').split(',')[1]
    },
    { width, height, data: Array.from(data) },
  )
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') }
}

async function openedRemoval(page) {
  await page.locator('.sf-project>button').click()
  await page.locator('.sf-project').getByRole('button', { name: 'Project studio', exact: true }).click()
  const modal = page.locator('dialog[open]')
  await modal.getByRole('button', { name: 'Furniture removal', exact: true }).click()
  return modal
}

async function backupProject(page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const backup = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Project backup' }).click()
  return readProject(JSON.parse(await readFile(await (await backup).path(), 'utf8')).project)
}

async function verifyPlanRemoval(page) {
  const before = await backupProject(page)
  let modal = await openedRemoval(page)
  const showPreview = async (scope) => {
    await modal.getByText('Clear plan furniture', { exact: true }).click()
    await modal.getByLabel('Plan scope').selectOption(scope)
    await modal.getByRole('list', { name: 'Furniture to remove' }).waitFor()
  }
  await showPreview('project')
  await modal.getByRole('button', { name: 'Close', exact: true }).click()
  assert.deepEqual((await backupProject(page)).floors, before.floors)

  for (const scope of ['room', 'floor', 'project']) {
    modal = await openedRemoval(page)
    await showPreview(scope)
    const expected = before.floors.map((floor, level) => ({
      ...floor,
      rooms: floor.rooms.map((room, index) => {
        const selected = scope === 'project' || (level === 0 && (scope === 'floor' || index === 0))
        return selected ? { ...room, items: room.items.filter(isStationaryFixture) } : room
      }),
    }))
    const countItems = (floors) =>
      floors.flatMap((floor) => floor.rooms).reduce((n, room) => n + room.items.length, 0)
    const removed = countItems(before.floors) - countItems(expected)
    assert.ok(removed > 0)
    await modal
      .getByRole('status')
      .filter({ hasText: new RegExp('^' + removed + ' movable item') })
      .waitFor()
    assert.ok(await modal.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
    await modal.getByRole('button', { name: 'Remove plan furniture', exact: true }).click()
    await modal.waitFor({ state: 'hidden' })
    const edited = await backupProject(page)
    assert.deepEqual(edited.floors, expected)
    assert.deepEqual(edited.estimate, before.estimate)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    assert.deepEqual((await backupProject(page)).floors, before.floors)
  }
}

try {
  for (const width of [1340, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, acceptDownloads: true })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) errors.push(req.url())
    })
    if (width === 375) {
      await page.addInitScript(() => {
        globalThis.removalBridgeCalls = 0
        Object.defineProperty(globalThis, 'webkit', {
          value: {
            messageHandlers: {
              sitefoldFurnitureMasks: {
                postMessage: ({ base64 }) => {
                  if (typeof base64 === 'string' && base64.length) globalThis.removalBridgeCalls++
                  return Promise.reject(Error('Vision unavailable'))
                },
              },
            },
          },
        })
      })
    }
    await page.context().setOffline(true)
    await page.goto(url)
    await page.locator('.sf-board').waitFor()
    await verifyPlanRemoval(page)
    const modal = await openedRemoval(page)
    const click = (name) => modal.getByRole('button', { name, exact: true }).click()
    const upload = modal.getByLabel('Upload a room photo')
    await upload.setInputFiles({
      name: 'invalid.png',
      mimeType: 'image/png',
      buffer: Buffer.from('not an image'),
    })
    await modal
      .getByRole('alert')
      .getByText(/could not be opened/)
      .waitFor()
    await upload.setInputFiles(await encode(page, uniformFixture(), 'plain-room.png'))
    await modal.getByText('No distinct objects found.', { exact: false }).waitFor()
    assert.equal(await modal.getByText('Clear plan furniture', { exact: true }).count(), 0)
    const render = modal.getByRole('button', { name: 'Remove selected areas' })
    await render.and(modal.locator('button:disabled')).waitFor()
    await click('Add to mask')
    await modal.getByLabel(/Editable removal mask/).press('Enter')
    await render.and(modal.locator('button:enabled')).waitFor()
    await click('Undo mask edit')
    await render.and(modal.locator('button:disabled')).waitFor()

    await upload.setInputFiles(await encode(page, scene, 'room-with-sofa.png'))
    await modal.getByRole('checkbox', { name: 'Object 1', exact: true }).waitFor()
    assert.equal(await modal.getByRole('checkbox', { name: /Object / }).count(), 2)
    assert.equal(await modal.getByRole('checkbox', { name: 'Possible window' }).isChecked(), true)
    assert.equal(await modal.getByRole('checkbox', { name: 'Possible door' }).isChecked(), true)
    assert.equal(await modal.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), true)
    if (process.env.REMOVAL_SHOTS)
      await page.screenshot({ path: resolve(process.env.REMOVAL_SHOTS, 'mask-' + width + '.png') })
    await click('Remove selected areas')
    await modal.getByRole('button', { name: 'Result', exact: true, pressed: true }).waitFor()
    await click('Original')
    await modal.getByAltText('Original room photo').waitFor()
    await click('Result')
    await modal.getByAltText(/with selected areas reconstructed/).waitFor()
    if (process.env.REMOVAL_SHOTS)
      await page.screenshot({ path: resolve(process.env.REMOVAL_SHOTS, 'result-' + width + '.png') })
    const downloaded = page.waitForEvent('download')
    await click('Download edited photo')
    const png = await downloaded
    assert.equal(png.suggestedFilename(), 'room-with-sofa-edited.png')
    const encoded = (await readFile(await png.path())).toString('base64')
    const changed = await page.evaluate(async (encoded) => {
      const photo = new Image()
      photo.src = 'data:image/png;base64,' + encoded
      await photo.decode()
      const canvas = document.createElement('canvas')
      canvas.width = photo.naturalWidth
      canvas.height = photo.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(photo, 0, 0)
      return [
        [100, 133],
        [80, 60],
        [240, 80],
      ].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data))
    }, encoded)
    const background = roomFixture(false)
    const sourcePixel = (x, y) =>
      Array.from(scene.data.subarray(4 * (y * scene.width + x), 4 * (y * scene.width + x + 1)))
    assert.notDeepEqual(changed[0], sourcePixel(100, 133))
    assert.ok(Math.abs(changed[0][0] - background.data[4 * (133 * scene.width + 100)]) < 28)
    assert.deepEqual(changed.slice(1), [sourcePixel(80, 60), sourcePixel(240, 80)])
    await click('Save to Field notes')
    await modal.getByRole('button', { name: 'Saved to Field notes' }).waitFor()
    await modal
      .getByLabel('Or use a Field note photo')
      .selectOption({ label: 'Furniture removal preview' })
    await modal.getByText('Furniture removal preview', { exact: true }).first().waitFor()
    await click('Close')
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    const backup = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Project backup' }).click()
    const saved = readProject(JSON.parse(await readFile(await (await backup).path(), 'utf8')).project)
    const note = saved.floors
      .flatMap((f) => f.rooms)
      .flatMap((r) => r.notes)
      .find((note) => note.title === 'Furniture removal preview')
    assert.ok(note.photo.startsWith('data:image/jpeg;base64,'))
    assert.match(note.text, /Edited copy of room-with-sofa\.png/)

    await page.locator('.sf-project>button').click()
    await page.locator('.sf-project').getByRole('button', { name: 'New project', exact: true }).click()
    await modal.getByLabel('Project name').fill('Empty photo workspace')
    await click('Create project')
    await openedRemoval(page)
    assert.equal(await modal.getByLabel('Study room').count(), 0)
    await modal.getByText('Clear plan furniture', { exact: true }).click()
    assert.equal(await modal.getByRole('button', { name: 'Remove plan furniture' }).isDisabled(), true)
    await upload.setInputFiles(await encode(page, scene, 'room-without-plan.png'))
    await render.and(modal.locator('button:enabled')).waitFor()
    await click('Remove selected areas')
    await modal.getByRole('button', { name: 'Download edited photo' }).waitFor()
    assert.equal(await modal.getByRole('button', { name: 'Save to Field notes' }).count(), 0)
    if (width === 375) assert.ok(await page.evaluate(() => globalThis.removalBridgeCalls >= 3))
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      'Verified offline plan clearing and undo, furniture detection, protected architecture, brush, PNG and room notes at',
      width,
    )
  }
} finally {
  await browser.close()
}
