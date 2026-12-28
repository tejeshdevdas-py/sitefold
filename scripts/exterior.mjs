import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { readProject } from '../src/model.js'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
const errors = []
async function blockCanvasReads(page) {
  await page.evaluate(() => {
    const read = CanvasRenderingContext2D.prototype.getImageData
    window.restoreReads = () => (CanvasRenderingContext2D.prototype.getImageData = read)
    window.readAttempts = 0
    CanvasRenderingContext2D.prototype.getImageData = function () {
      window.readAttempts++
      throw new DOMException('The object is in an invalid state.', 'InvalidStateError')
    }
  })
}
async function editor(width) {
  const p = await browser.newPage({ viewport: { width, height: 872 }, acceptDownloads: true })
  p.setDefaultTimeout(25000)
  p.on('pageerror', (err) => errors.push(err.message))
  p.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push('Unexpected request ' + req.url())
  })
  const modal = p.locator('dialog[open]')
  const btn = (name, root = p) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => btn(name, root).click()
  const menu = async (name) => {
    const project = p.locator('.sf-project')
    await project.locator('> button').click()
    await click(name, project)
  }
  const save = async (name) => {
    const response = p.waitForEvent('download')
    await click(name)
    return readFile(await (await response).path())
  }
  const project = async () => {
    await click('Export')
    return readProject(JSON.parse(await save('Project backup')).project)
  }
  const glb = async (embed) => {
    await click('Export GLB')
    const toggle = modal.getByLabel('Embed exterior photos')
    assert.equal(await toggle.isChecked(), false)
    if (embed) await toggle.check()
    const file = await save('Download GLB')
    assert.equal(file.readUInt32LE(0), 0x46546c67)
    assert.equal(file.readUInt32LE(8), file.length)
    return JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)))
  }
  await p.goto(new URL('../dist/Sitefold.html', import.meta.url).href)
  await p.locator('.sf-board').waitFor()
  return { p, modal, btn, click, menu, project, glb }
}
try {
  const { p, modal, btn, click, menu, project, glb } = await editor(1400)
  await menu('Exterior photos')
  const views = await modal.locator('.sf-ext-example img').evaluate(async (image) => {
    await image.decode()
    const c = document.createElement('canvas')
    const w = image.naturalWidth / 2
    const h = image.naturalHeight / 2
    c.width = w * 1.5
    c.height = h * 1.5
    return [0, 1, 2, 3].map((i) => {
      c.getContext('2d').drawImage(
        image,
        (i % 2) * w,
        Math.floor(i / 2) * h,
        w,
        h,
        0,
        0,
        c.width,
        c.height,
      )
      return c.toDataURL('image/jpeg', 0.95).split(',')[1]
    })
  })
  await click('Try Alder House')
  await btn('Build example').waitFor()
  assert.equal(await btn('Gable', modal).getAttribute('aria-pressed'), 'true')
  const rise = Number(await modal.getByLabel('Roof rise').inputValue())
  assert.ok(rise > 2.8 && rise < 4.2)
  await click('View right elevation')
  await btn('Gable peak point', modal).waitFor()
  await click('View front elevation')
  await btn('Left eave', modal).press('ArrowRight')
  assert.ok(await btn('Reset photo points').isEnabled())
  await click('Reset photo points')
  await click('Hip', modal)
  await modal.getByRole('slider').waitFor()
  await click('Fit from photos')
  // WebKit can lose access to every readback after the preview has rendered.
  await blockCanvasReads(p)
  await click('Build example')
  await p.locator('.sf-building, .sf-ext [role=alert]').first().waitFor()
  await p.evaluate(() => window.restoreReads())
  assert.equal(await modal.getByRole('alert').count(), 0)
  assert.equal(await p.evaluate(() => window.readAttempts), 0)
  await p.locator('.sf-building').waitFor()
  const fitted = await project()

  // Reopening reconstructs the inputs from the local JPEGs after the buffers were released.
  await click('Exterior photos', p.locator('.sf-building'))
  await btn('Build exterior', modal).waitFor()
  await p.evaluate(() => {
    const read = CanvasRenderingContext2D.prototype.getImageData
    let expected, offset
    window.failedReads = 0
    window.verifiedFaces = 0
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      const pixels = read.apply(this, args)
      if (this.canvas.width === 768 && this.canvas.height === 512 && args[3] === 512) {
        expected = pixels.data
        offset = 0
        window.failedReads++
        throw new DOMException('The object is in an invalid state.', 'InvalidStateError')
      }
      if (expected && this.canvas.width === 768 && this.canvas.height < 512) {
        if (pixels.data.some((value, i) => value !== expected[offset + i]))
          throw Error('A recovered scanline differs from the original photo')
        offset += pixels.data.length
        if (offset === expected.length) {
          window.verifiedFaces++
          expected = null
        }
      }
      return pixels
    }
  })
  await click('Build exterior')
  await modal.waitFor({ state: 'hidden' })
  assert.equal(await p.evaluate(() => window.failedReads), 4)
  assert.equal(await p.evaluate(() => window.verifiedFaces), 4)
  await click('Undo')
  assert.deepEqual((await project()).exterior, fitted.exterior)
  await p.locator('.sf-building').waitFor()
  assert.equal(fitted.floors.length, 2)
  assert.equal(fitted.exterior.roof.type, 'gable')
  assert.equal(fitted.exterior.roof.axis, 'x')
  for (const side of ['front', 'right', 'back', 'left']) {
    const face = fitted.exterior.faces[side]
    assert.ok(face.src && (['front', 'back'].includes(side) ? face.slope : face.gable))
    assert.ok(!JSON.stringify(face).includes('original'))
  }
  const clean = await glb(false)
  assert.ok(!clean.images && !clean.textures)
  assert.ok(clean.nodes.some((n) => n.name === 'Roof structure'))
  const styled = await glb(true)
  assert.equal(styled.images.length, 8)
  assert.ok(
    styled.images.every((x) => Number.isInteger(x.bufferView) && x.mimeType === 'image/jpeg' && !x.uri),
  )
  assert.ok(!JSON.stringify(styled).includes('data:image/'))
  assert.equal(styled.nodes.filter((n) => n.name === 'Exterior').length, 2)
  assert.ok(styled.nodes.some((n) => n.name === 'Stair flight'))
  assert.ok(styled.nodes.some((n) => n.name === 'Furniture'))
  await click('Undo')
  assert.equal((await project()).exterior, undefined)
  await click('Redo')
  await p.locator('[aria-label="Saved"]').waitFor()
  await p.reload()
  await p.locator('.sf-board').waitFor()
  assert.deepEqual((await project()).exterior, fitted.exterior)
  await click('3D view')
  await click('Exterior photos', p.locator('.sf-building'))
  await modal.locator('.sf-ext-saved').waitFor()
  await click('Remove exterior')
  await p.locator('dialog[open]').waitFor({ state: 'hidden' })
  assert.deepEqual((await project()).floors, fitted.floors)
  console.log(
    'Passed photo detection, editing, texture export opt-in, roof geometry, rollback, persistence and removal.',
  )
  await p.close()

  const mobile = await editor(390)
  await mobile.menu('LiDAR capture')
  await mobile.click('Try four room scans')
  await mobile.modal.getByLabel('Destination').selectOption('new')
  await mobile.modal.getByLabel('Project name').fill('Field capture')
  await mobile.click('Merge floor')
  await mobile.p.locator('.sf-project>button').filter({ hasText: 'Field capture' }).waitFor()
  const survey = await mobile.project()
  await mobile.menu('Exterior photos')
  async function upload(name, files) {
    const chooser = mobile.p.waitForEvent('filechooser')
    await mobile.click(name)
    await (await chooser).setFiles(files)
    await mobile.p.locator('.sf-ext[aria-busy=false]').waitFor()
  }
  await upload('Choose photos', [
    { name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid') },
  ])
  await mobile.modal.getByRole('alert').waitFor()
  const photo = (i) => ({
    name: ['front.jpg', 'right.jpg', 'back.jpg', 'left.jpg'][i],
    mimeType: 'image/jpeg',
    buffer: Buffer.from(views[i], 'base64'),
  })
  await upload('Choose photos', [photo(2), photo(3), photo(0), photo(1)])
  await mobile.btn('Build exterior').waitFor()
  assert.ok(await mobile.modal.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await mobile.click('View left elevation')
  await mobile.modal.getByLabel('Assign side').selectOption('right')
  await mobile.click('Flat', mobile.modal)
  await mobile.click('Fit from photos')
  const review = mobile.modal.locator('.sf-ext-confirm input')
  if (await review.count()) await review.check()
  await blockCanvasReads(mobile.p)
  await mobile.click('Build exterior')
  await mobile.p.locator('.sf-building').waitFor()
  await mobile.p.evaluate(() => window.restoreReads())
  assert.equal(await mobile.p.evaluate(() => window.readAttempts), 0)
  const result = await mobile.project()
  assert.equal(result.floors[0].rooms.length, 4)
  assert.deepEqual(result.floors, survey.floors)
  assert.equal(result.exterior.roof.type, 'gable')
  assert.equal(result.exterior.roof.axis, 'x')
  assert.ok(result.exterior.faces.front.slope && result.exterior.faces.right.gable)
  assert.deepEqual(errors, [])
  console.log(
    'Passed mobile file errors, four shuffled elevation uploads and photo registration on a LiDAR floor without changing measurements.',
  )
} finally {
  await browser.close()
}
