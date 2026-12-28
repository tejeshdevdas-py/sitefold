// Offline integration check. Use the actual reconstructed mesh and original
// synthetic JPEGs. The simulated bridge supplies known cameras in the mesh's
// local coordinate frame. This isolates training from native pose recovery.
import { chromium } from 'playwright-core'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { fittedCamera } from '../src/splatTraining.js'
import { importGaussians } from '../src/twinData.js'
const read = async (f) => JSON.parse(await readFile(f))
const [folder, preset = 'compact', screenshot] = process.argv.slice(2)
assert.ok(
  folder,
  'Usage: node scripts/archiveTraining.mjs <fixture-folder> [compact|standard|detail] [preview.png]',
)
const j = await read(join(folder, 'Rowan-House.sitefold'))
const mesh = (j.project.exterior = await read(join(folder, 'Rowan-Preview.sfmesh')))
const { views } = await read(join(folder, 'Rowan.sftrain'))
// Undo the archive-to-plan similarity transform for the camera centers and axes.
const { id, fit: m } = mesh.detail
const norm = m[0] ** 2 + m[1] ** 2 + m[2] ** 2
const inv = m.slice()
for (let i = 0; i < 3; i++) {
  for (let k = 0; k < 3; k++) inv[4 * i + k] = m[4 * k + i] / norm
  inv[i * 4 + 3] = -[0, 1, 2].reduce((v, k) => v + inv[4 * i + k] * m[k * 4 + 3], 0)
}
const frames = await Promise.all(
  views.map(async (v) => {
    const width = 1152,
      height = 900
    const pose = fittedCamera(v, width, height, [inv])
    assert.match(v.name, /^IMG_\d{4}\.jpg$/)
    const jpeg = (await readFile(join(folder, 'photos', v.name))).toString('base64')
    return { width, height, pose, jpeg }
  }),
)
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1250, height: 823 }, acceptDownloads: true })
  await page.context().setOffline(true)
  page.setDefaultTimeout(25000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(
    ({ frames, id }) => {
      window.readSet = new Set()
      window.webkit = {
        messageHandlers: {
          sitefoldTraining: {
            async postMessage({ id: query, index, edge }) {
              if (id !== query) throw Error('Wrong model')
              if (index === -1)
                return JSON.stringify(
                  frames.map(({ width, height, pose }) => ({ width, height, pose })),
                )
              window.readSet.add(index)
              const img = new Image()
              img.src = 'data:image/jpeg;base64,' + frames[index].jpeg
              await img.decode()
              const c = document.createElement('canvas'),
                width = (c.width = edge),
                height = (c.height = Math.round((img.height * edge) / img.width))
              const g = c.getContext('2d')
              g.drawImage(img, 0, 0, width, height)
              const data = g.getImageData(0, 0, width, height).data
              let s = ''
              for (let i = 0; i < data.length; i += 16000)
                s += String.fromCharCode(...data.slice(i, i + 16000))
              return JSON.stringify({ width, height, rgba: btoa(s) })
            },
          },
        },
      }
    },
    { id, frames },
  )
  await page.goto(pathToFileURL(process.env.ARCHIVE_TRAIN_HTML || 'dist/Sitefold.html').href)
  const proj = page.locator('.sf-project')
  await page
    .locator('input[accept^=".sitefold"]')
    .setInputFiles({
      name: 'Rowan.sitefold',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(j)),
    })
  const modal = page.locator('dialog[open]')
  const click = (name, r = modal) => r.getByRole('button', { name, exact: true }).click()
  await proj.locator('> button').filter({ hasText: 'Rowan House' }).click()
  await click('Project studio', proj)
  await click('Digital twin')
  await click('Train splats')
  assert.equal(await modal.getByLabel('Photo source').inputValue(), 'native')
  await modal.getByLabel('Training budget').selectOption(preset)
  await click('Start training')
  await modal
    .getByText('Training complete', { exact: true })
    .or(modal.getByRole('alert'))
    .first()
    .waitFor({ timeout: preset === 'detail' ? 3600000 : 360000 })
  console.log((await modal.innerText()).slice(0, 490))
  assert.equal(await modal.getByRole('alert').count(), 0)
  const score = await modal.locator('.sf-learn-score').innerText()
  const [after, before] = Array.from(score.matchAll(/([\d.]+) dB/g), (r) => Number(r[1]))
  assert.equal(await page.evaluate(() => window.readSet.size), 40)
  // Evaluate on a fixed independent reference, excluding the background
  // and a one-pixel band along the exterior boundary.
  const truth = views[34].src
  const field = await page.locator('canvas[aria-label="Learned view"]').evaluate(async (c, src) => {
    const { width: w, height: h } = c,
      output = c.getContext('2d').getImageData(0, 0, w, h).data
    const ref = new Image()
    ref.src = src
    await ref.decode()
    const g = new OffscreenCanvas(w, h).getContext('2d')
    g.drawImage(ref, 0, 0, w, h)
    const gt = g.getImageData(0, 0, w, h).data
    let sum = 0,
      n = 0,
      all = 0
    function foreground(t) {
      return Math.max(Math.abs(gt[t] - 14), Math.abs(gt[t + 1] - 21), Math.abs(gt[t + 2] - 22)) > 34
    }
    for (let i = 0; i < output.length; i += 4) {
      const err =
        ((gt[i] - output[i]) ** 2 +
          (gt[i + 1] - output[i + 1]) ** 2 +
          (gt[i + 2] - output[i + 2]) ** 2) /
        (3 * 255 ** 2)
      all += err
      if ([0, -4, 4, -4 * w, 4 * w].every((k) => foreground(i + k))) {
        sum += err
        n++
      }
    }
    return { maskPixels: n, buildingMSE: sum / n, fullMSE: all / (w * h) }
  }, truth)
  console.log(field)
  assert.ok(
    field.maskPixels > 10000 && field.buildingMSE < 0.015,
    'Check the trained building against the first withheld view',
  )
  if (screenshot) await page.screenshot({ path: screenshot })
  await click('View trained twin')
  const download = page.waitForEvent('download')
  await click('.ply')
  const bytes = await readFile(await (await download).path())
  const model = importGaussians(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    'export.ply',
  )
  console.log({ after, before, count: model.data.length / 12, coefficients: model.sh.length, errors })
  assert.ok(after > before)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
