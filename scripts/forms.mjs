import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { Box3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const entry = [
  "import { useState } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import FormStudio from './src/FormStudio.jsx'",
  "import { Modal } from './src/ui.jsx'",
  "import { newFloor, newProject, room } from './src/model.js'",
  "import { rect } from './src/geometry.js'",
  "import './src/app.css'",
  "import './src/studio.css'",
  "const project = newProject('Form test')",
  "const measured = room('living', rect(10, 4, 6, 4), 'Measured room')",
  "const original = newFloor('Ground floor', [measured])",
  'function Example() {',
  '  const [floor, apply] = useState(original)',
  '  const [show, setShow] = useState(true)',
  '  const close = () => setShow(false)',
  "  return <><output aria-label='Plan wall count'>{floor.rooms[0].points.length}</output>",
  "    {show && <Modal wide title='Form studio' close={close}>",
  "      <FormStudio {...{ project, floor, close, apply }} room={floor.rooms[0]} units='m' />",
  '    </Modal>}</>',
  '}',
  "createRoot(document.getElementById('root')).render(<Example />)",
].join('\n')
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'jsx' },
  absWorkingDir: root,
  outdir: 'dist',
  write: false,
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  target: 'es2022',
  loader: { '.woff2': 'dataurl' },
})
const js = bundle.outputFiles.find((file) => file.path.endsWith('.js')).text
const css = bundle.outputFiles.find((file) => file.path.endsWith('.css')).text
const html =
  '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
  css +
  '</style><div id="root"></div><script>' +
  js.replace(/<\/script/gi, '<\\/script') +
  '</script>'

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const requests = []
const errors = []

async function editor(width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, acceptDownloads: true })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => requests.push(request.url()))
  await page.context().setOffline(true)
  await page.setContent(html)
  await page.getByRole('dialog', { name: 'Form studio' }).waitFor()
  return page
}

async function download(page, label) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: label, exact: true }).click()
  return await pending
}

try {
  const desktop = await editor(1200)
  const canvas = desktop.locator('.sf-formstudio-canvas canvas')
  await canvas.waitFor()
  const capture = await canvas.screenshot()
  await desktop.getByRole('region', { name: 'Interactive 3D form preview' }).press('ArrowRight')
  assert.notDeepEqual(await canvas.screenshot(), capture)
  await desktop.getByRole('button', { name: 'Reset view' }).click()

  for (const [label, expected] of [
    ['Arc wall', 'arc'],
    ['Arched opening', 'arch'],
    ['Barrel vault', 'vault'],
    ['Spiral stair', 'spiral'],
  ]) {
    await desktop.getByRole('button', { name: label, exact: true }).click()
    const file = await download(desktop, 'Download GLB')
    assert.match(file.suggestedFilename(), /\.glb$/)
    const bytes = await readFile(await file.path())
    assert.equal(bytes.toString('utf8', 0, 4), 'glTF')
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const gltf = await new GLTFLoader().parseAsync(data, '')
    let form
    gltf.scene.traverse((object) => {
      if (object.userData.form === expected) form = object
    })
    assert.equal(form?.userData.units, 'meters')
    const bounds = new Box3().setFromObject(form)
    assert.ok(bounds.min.x >= 9.5 && bounds.max.x <= 16.5)
    assert.ok(bounds.max.y >= 2.69)
  }

  await desktop.getByLabel('Stair diameter').fill('99')
  assert.ok(await desktop.getByRole('button', { name: 'Download GLB' }).isDisabled())
  await desktop.getByLabel('Stair diameter').fill('2')
  const settings = await download(desktop, 'Save settings')
  const settingsBytes = await readFile(await settings.path())
  assert.equal(JSON.parse(settingsBytes).settings.diameter, 2)
  await desktop.getByRole('button', { name: 'Arc wall', exact: true }).click()
  await desktop.locator('input[type=file]').setInputFiles({
    name: 'saved.form.json',
    mimeType: 'application/json',
    buffer: settingsBytes,
  })
  await desktop.getByLabel('Stair diameter').waitFor()
  assert.equal(await desktop.getByLabel('Stair diameter').inputValue(), '2')
  await desktop.getByRole('button', { name: 'Arc wall', exact: true }).click()
  await desktop.getByLabel('Bow depth').fill('0,8')
  assert.equal(await desktop.getByLabel('Bow depth').inputValue(), '0,8')
  await desktop.getByRole('button', { name: 'Apply to plan' }).click()
  assert.ok(Number(await desktop.getByLabel('Plan wall count').textContent()) > 4)

  const mobile = await editor(375)
  await mobile.getByRole('button', { name: 'Barrel vault' }).click()
  assert.ok(
    await mobile.locator('.sf-formstudio').evaluate((node) => node.scrollWidth <= node.clientWidth),
  )
  assert.ok(await mobile.getByRole('button', { name: 'Download GLB' }).isEnabled())
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('Offline forms desktop/mobile smoke check passed')
} finally {
  await browser.close()
}
