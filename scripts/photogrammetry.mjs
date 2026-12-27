// Exercise a local editor using only generated photos and an unmodified backup.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright-core'
import { readProject } from '../src/model.js'

const base = resolve(process.argv[2])
const server = spawn(
  process.env.PYTHON || 'python',
  ['-u', '-m', 'photogrammetry', 'serve', '--port', '0'],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] },
)
let browser
try {
  const url = String((await once(server.stdout, 'data'))[0]).split(' ')[1]
  assert.ok(url.startsWith('http://127.0.0.1:'))
  browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome', headless: true })
  const p = await browser.newPage({ viewport: { width: 1280, height: 840 }, acceptDownloads: true })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (req) => {
    if (!req.url().startsWith(url) && /^https?:/.test(req.url())) errors.push(req.url())
  })
  const click = (name, root = p) => root.getByRole('button', { name, exact: true }).click()
  const save = async (name) => {
    const wait = p.waitForEvent('download')
    await click(name)
    return await wait
  }
  await p.goto(url)
  await p.locator('.sf-board').waitFor()
  const source = join(base, 'Rowan-House.sitefold')
  await p.locator('input[accept^=".sitefold"]').setInputFiles(source)
  const proj = p.locator('.sf-project')
  await proj.locator('>button').filter({ hasText: 'Rowan House' }).click()
  await click('Photogrammetry', proj)
  const modal = p.locator('dialog[open]')
  const photos = (await readdir(join(base, 'photos'))).map((x) => join(base, 'photos', x))
  await modal.locator('input[type=file][multiple]').setInputFiles(photos)
  await modal.getByLabel('Reconstruction detail').selectOption('draft')
  await click('Reconstruct and align')
  await modal.locator('.sf-pg-progress').waitFor()
  await modal.locator('.sf-pg-progress').waitFor({ state: 'hidden', timeout: 600000 })
  assert.equal(await modal.getByRole('alert').count(), 0, await modal.innerText())
  await modal.locator('.sf-pg-preview canvas').waitFor()
  await click('Measured walls')
  const check = modal.getByRole('checkbox')
  if (await check.count()) {
    assert.ok(await modal.getByRole('button', { name: 'Merge with interior' }).isDisabled())
    await check.check()
  }
  const mesh = await save('Save mesh with textures')
  await mesh.saveAs(join(base, 'recovered.sfmesh'))
  await click('Merge with interior')
  await p.locator('.sf-building').waitFor()
  await click('Export')
  const backup = await save('Project backup')
  const project = readProject(JSON.parse(await readFile(await backup.path())).project)
  assert.deepEqual(project.floors, readProject(JSON.parse(await readFile(source)).project).floors)
  assert.ok(project.exterior.stats.cameras >= 30)
  await p.locator('[aria-label="Saved"]').waitFor({ state: 'attached' })
  await p.reload()
  await proj.locator('>button').filter({ hasText: 'Rowan House' }).waitFor()
  await click('3D view')
  await p.locator('.sf-building').waitFor()
  for (const embed of [false, true]) {
    await click('Export GLB')
    const toggle = modal.getByLabel('Embed exterior photos')
    assert.ok(!(await toggle.isChecked()))
    if (embed) await toggle.check()
    const file = await save('Download GLB')
    const b = await readFile(await file.path())
    const gltf = JSON.parse(b.toString('utf8', 20, 20 + b.readInt32LE(12)))
    assert.equal(gltf.images?.length ?? 0, embed ? 1 : 0)
    for (const name of ['Survey exterior', 'Survey roof', 'Furniture', 'Stair flight'])
      assert.ok(gltf.nodes.some((n) => n.name === name))
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed desktop photogrammetry, measured room preservation, persistence and GLB privacy',
    project.exterior.stats,
  )
} finally {
  await browser?.close()
  server.kill()
}
