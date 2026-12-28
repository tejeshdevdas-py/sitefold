import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { exampleTraining } from '../src/splatExample.js'
import { importGaussians } from '../src/twinData.js'

const output = process.argv[2]
const url = process.env.TRAIN_URL || new URL('../dist/Sitefold.html', import.meta.url).href
const browser = process.env.TRAIN_WEBKIT
  ? await webkit.launch()
  : await chromium.launch({
      channel: process.env.CHROME_CHANNEL || 'chrome',
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    })
async function makeSet(p) {
  const input = exampleTraining()
  const views = []
  for (let i = 0; i < input.frames; i++) {
    const { rgba, ...camera } = input.frame(i)
    const src = await p.evaluate(
      ({ width, height, pixels }) => {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        canvas
          .getContext('2d')
          .putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0)
        return canvas.toDataURL('image/jpeg', 0.97)
      },
      { ...camera, pixels: Array.from(rgba) },
    )
    views.push({ ...camera, src })
  }
  const points = []
  for (let j = 0; j < input.seed.length; j += 12) {
    const [x, y, z, , , , , , , , , rgb] = input.seed.subarray(j, j + 12)
    points.push([x, y, z, 0.096, rgb >>> 16, (rgb >>> 8) & 255, rgb & 255])
  }
  return Buffer.from(JSON.stringify({ version: 1, format: 'sitefold-training', points, views }))
}

try {
  for (const width of [1340, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 886 }, acceptDownloads: true })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(25000)
    const modal = page.locator('dialog[open]')
    const button = (name, root = modal) => root.getByRole('button', { name, exact: true })
    const click = async (...args) => button(...args).click()
    const open = async () => {
      await page.locator('.sf-project>button').click()
      await click('Project studio', page.locator('.sf-project'))
      await click('Digital twin')
      await click('Train splats')
    }
    const done = async () => {
      await modal
        .getByText('Training complete', { exact: true })
        .or(modal.getByRole('alert'))
        .first()
        .waitFor()
      assert.equal(await modal.getByRole('alert').count(), 0, await modal.innerText())
      const metrics = await modal.locator('.sf-learn-score').innerText()
      const [after, before] = Array.from(metrics.matchAll(/([\d.]+) dB/g), (m) => Number(m[1]))
      assert.ok(after > before + 2, metrics)
      assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
      console.log(width, metrics)
    }
    await page.goto(url)
    await page.locator('.sf-board').waitFor()
    const hosted = /^https?:/.test(url)
    if (hosted) await page.waitForFunction(() => navigator.serviceWorker.controller != null)
    await page.context().setOffline(true)
    page.on('response', (res) => {
      if (/^https?:/.test(res.url()) && !res.fromServiceWorker()) errors.push(res.url())
    })
    await open()
    if (width > 400) {
      const file = await makeSet(page)
      if (output) await writeFile(join(output, 'Cabin.sftrain'), file)
      await modal.getByLabel('Photo source').selectOption('file')
      const input = modal.getByLabel('Calibrated photos', { exact: true })
      const inputFile = (buffer) =>
        input.setInputFiles({ name: 'Cabin.sftrain', mimeType: 'application/octet-stream', buffer })
      await inputFile(Buffer.from('{}'))
      await click('Start training')
      await modal.getByText('Choose a Sitefold training set.').waitFor()
      await inputFile(file)
      await click('Start training')
      await done()
      if (output) await page.screenshot({ path: join(output, 'Twin-Training.png') })
      await click('View trained twin')
      await modal.getByText('Trained on this device', { exact: true }).waitFor()
      await page.waitForTimeout(330)
      if (!process.env.TRAIN_WEBKIT) {
        assert.equal(await modal.getByRole('alert').count(), 0, await modal.innerText())
        await modal.getByLabel('Gaussian twin viewport').waitFor()
        await click('Zoom in')
      }
      const download = page.waitForEvent('download')
      await click('.ply')
      const data = await readFile(await (await download).path())
      const model = importGaussians(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
        'Cabin.ply',
      )
      assert.ok(model.sh.some((c) => Math.abs(c) > 0.001))
      if (output) await writeFile(join(output, 'Cabin-Trained.ply'), data)
      await click('Train splats')
    }
    await click('Start training')
    await modal.getByText(/started at/).waitFor()
    await click('Pause')
    await button('Resume training').waitFor()
    assert.match(await modal.innerText(), /Saved step \d+/)
    await page.reload()
    await open()
    await click('Resume training')
    await done()
    await click('Back to viewer')
    await click('Train splats')
    await click('Open saved result')
    await done()
    await click('Delete saved run')
    await button('Start training').waitFor()
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
