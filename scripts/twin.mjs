import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { readProject, sample } from '../src/model.js'
import { importGaussians } from '../src/twinData.js'

const project = process.argv[2]
  ? readProject(JSON.parse(await readFile(process.argv[2], 'utf8')).project)
  : sample()
const result = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client'
      import TwinStudio from './src/TwinStudio.jsx'
      const project = window.exampleTwinProject
      createRoot(document.querySelector('main')).render(<TwinStudio project={project} floor={project.floors[0]} units="m"/>)
    `,
    resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    loader: 'jsx',
  },
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  outfile: 'twin-fixture.js',
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const one = (coords, rgb, sizes) => {
  const b = Buffer.alloc(32)
  coords.forEach((value, i) => b.writeFloatLE(value, i * 4))
  sizes.forEach((value, i) => b.writeFloatLE(value, 12 + i * 4))
  b.set([...rgb, 243, 255, 128, 128, 128], 24)
  return b
}
const front = one([0.52, 0.42, 0.74], [255, 0, 0], [0.2, 0.2, 0.2])
const behind = one([-0.52, -0.42, -0.74], [0, 0, 255], [0.4, 0.4, 0.4])
const testFile = {
  name: 'overlapping.splat',
  mimeType: 'application/octet-stream',
  buffer: Buffer.concat([front, behind]),
}

async function imageStats(page, locator, output) {
  const png = await locator.screenshot(output ? { path: output } : {})
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob())
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const { data: pixels } = context.getImageData(0, 0, image.width, image.height)
    const center = context.getImageData(image.width >> 1, image.height >> 1, 1, 1).data
    const unique = new Set()
    for (let i = 0; i < pixels.length; i += 4) {
      unique.add(pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2])
    }
    image.close()
    return { center: [...center], colors: unique.size }
  }, png.toString('base64'))
}

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'msedge',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  const failures = []
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, acceptDownloads: true })
  page.on('pageerror', (problem) => failures.push(problem.message))
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) failures.push(request.url())
  })
  await page.route(/^https?:/, (route) => route.abort())
  await page.setContent('<main></main>')
  await page.addStyleTag({ content: result.outputFiles.find((p) => p.path.endsWith('.css')).text })
  await page.evaluate((p) => {
    window.exampleTwinProject = p
  }, project)
  await page.addScriptTag({ content: result.outputFiles.find((p) => p.path.endsWith('.js')).text })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const twin = page.getByLabel('Gaussian twin viewport')
  const file = page.getByLabel('Gaussian file', { exact: true })
  if (project.exterior?.version === 2) {
    await page.getByText('Project photo mesh', { exact: true }).waitFor()
    await twin.waitFor()
    const original = await imageStats(page, twin, process.env.TWIN_SCREENSHOT)
    assert.ok(original.colors > 200, JSON.stringify(original))
    const overlay = page.getByLabel('Show measured outlines')
    if (await overlay.count()) {
      await overlay.check()
      const withOutlines = await imageStats(page, twin)
      assert.notDeepEqual(original, withOutlines)
      await page.getByLabel('Walk from room').selectOption({ index: 1 })
      assert.equal(
        await page.getByRole('button', { name: 'Walk', exact: true }).getAttribute('aria-pressed'),
        'true',
      )
      await click('Fit view')
    }
  }

  await click('Measured model')
  const measured = page.getByLabel('Measured model viewport')
  await measured.waitFor()
  const furnished = await imageStats(page, measured)
  assert.ok(furnished.colors > 100)
  await page.getByLabel('Hide virtual furnishings').check()
  const empty = await imageStats(page, measured)
  if (project.floors[0].rooms.some((room) => room.items.some((item) => item.type !== 'stairs')))
    assert.notDeepEqual(furnished, empty)

  await file.setInputFiles(testFile)
  await page.getByText('overlapping.splat', { exact: true }).waitFor()
  const imported = await imageStats(page, twin)
  assert.ok(imported.center[0] > 170 && imported.center[2] < 65, JSON.stringify(imported))
  for (const format of ['splat', 'ply']) {
    const pending = page.waitForEvent('download')
    await click('.' + format)
    const d = await pending
    assert.equal(d.suggestedFilename(), 'overlapping.' + format)
    const bytes = await readFile(await d.path())
    const actual = importGaussians(Uint8Array.from(bytes).buffer, d.suggestedFilename())
    assert.equal(actual.data.length, 24)
    assert.equal(actual.data[11], 0xff0000)
    assert.equal(actual.data[23], 255)
  }

  await click('Walk')
  await click('Move forward')
  await twin.focus()
  await page.keyboard.press('KeyD')
  await click('Fit view')
  assert.equal(
    await page.getByRole('button', { name: 'Orbit', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await page.getByLabel('Up axis').selectOption('-Z')
  const rotated = await imageStats(page, twin)
  assert.notDeepEqual(imported, rotated)

  await file.setInputFiles({ ...testFile, name: 'broken.splat', buffer: Buffer.alloc(31) })
  assert.match(await page.getByRole('alert').innerText(), /partial/)
  await twin.waitFor()
  assert.equal(await page.getByText('overlapping.splat', { exact: true }).count(), 1)
  await page.setViewportSize({ width: 380, height: 780 })
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
  )
  assert.deepEqual(failures, [])
  console.log(
    'Passed local Gaussian rendering and depth occlusion, orbit and walk, measured model, exports, invalid import retention and 380px layout.',
  )
} finally {
  await browser.close()
}
