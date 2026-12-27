// The same standalone editor runs inside the iOS app. Only the system photo
// sheet and its native mesh replies are simulated. The worker, JPEG decoder,
// alignment, automatic merge, history and review UI all run in the browser.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { newProject, readProject, room } from '../src/model.js'

const outline = [
  [0, 0],
  [10, 0],
  [10, 3],
  [4, 3],
  [4, 7],
  [0, 7],
]
const source = newProject('Elbow')
const interior = room(
  'office',
  outline.map(([x, y]) => ({ x, y })),
)
interior.height = 3
source.floors[0].rooms.push(interior)
const original = readProject(source)

function nativeMesh() {
  const vertices = [],
    faces = [],
    coords = []
  function triangle(...corners) {
    for (const [x, y, z] of corners) {
      // An unknown yaw, origin and scale relative to the measured interior.
      vertices.push(6 - 0.7 * z, 0.7 * y - 2, 0.7 * x + 1)
      faces.push(faces.length)
    }
    coords.push(0, 0, 65535, 0, 0, 65535)
  }
  for (const [i, [x, z]] of outline.entries()) {
    const [u, v] = outline[(i + 1) % outline.length]
    triangle([x, 0, z], [u, 0, v], [u, 3, v])
    triangle([x, 0, z], [u, 3, v], [x, 3, z])
  }
  triangle([-25, 0, -25], [25, 0, 0], [0, 0, 25])
  const pack = (a) => Buffer.from(a.buffer).toString('base64')
  return {
    positions: pack(new Float32Array(vertices)),
    indices: pack(new Uint32Array(faces)),
    uv: pack(new Uint16Array(coords)),
  }
}

const browser = await chromium.launch({
  channel: process.env.CHROME_CHANNEL || 'chrome',
  headless: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, offline: true })
  const errors = []
  page.setDefaultTimeout(15000)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url())
  })
  await page.addInitScript((mesh) => {
    const state = (window.capture = { calls: 0, reads: 0 })
    let bytes
    window.webkit = {
      messageHandlers: {
        sitefoldPhotos: {
          postMessage: async () => {
            if (++state.calls === 1) return null
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 64
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = '#bc8e65'
            ctx.fillRect(0, 0, 64, 64)
            const atlas = canvas.toDataURL('image/jpeg')
            const warnings = state.calls === 3 ? ['Inspect the roof edge before merging.'] : []
            // A valid but unusable model tests recovery without another camera pass.
            if (state.calls === 4) {
              const flat = new Float32Array(
                Uint8Array.from(atob(mesh.positions), (c) => c.charCodeAt(0)).buffer,
              )
              for (let i = 1; i < flat.length; i += 3) flat[i] = 0
              mesh.positions = btoa(String.fromCharCode(...new Uint8Array(flat.buffer)))
            }
            bytes = new TextEncoder().encode(
              JSON.stringify({ ...mesh, atlas, warnings, photos: 16, skipped: 0 }),
            )
            return { token: 'mock', length: bytes.length }
          },
        },
        sitefoldPhotoRead: {
          postMessage: async ({ token, offset }) => {
            if (token !== 'mock') throw Error('Unknown transfer')
            state.reads++
            return btoa(String.fromCharCode(...bytes.slice(offset, offset + 333)))
          },
        },
        sitefoldShare: {
          postMessage: async (data) => {
            window.shared = data
            return true
          },
        },
      },
    }
  }, nativeMesh())
  const project = page.locator('.sf-project'),
    modal = page.locator('dialog[open]')
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const click = (name, root) => button(name, root).click()
  const open = async () => {
    await project.locator('> button').click()
    await click('Photogrammetry', project)
  }
  const backup = async () => {
    await page.evaluate(() => {
      window.shared = null
    })
    await click('Export')
    await click('Project backup')
    await page.waitForFunction(() => window.shared?.name.endsWith('.sitefold'))
    const encoded = await page.evaluate(() => window.shared.base64)
    const result = readProject(JSON.parse(Buffer.from(encoded, 'base64')).project)
    assert.deepEqual(result.floors, original.floors)
    return result
  }

  await page.goto(new URL('../dist/Sitefold.html', import.meta.url).href)
  await page.locator('.sf-board').waitFor()
  await page.locator('input[accept^=".sitefold"]').setInputFiles({
    name: 'Elbow.sitefold',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ sitefold: 1, project: source })),
  })
  await project.locator('>button').filter({ hasText: 'Elbow' }).waitFor()
  await open()
  await click('Reconstruct on device')
  await page.waitForFunction(() => window.capture.calls === 1)
  await button('Reconstruct on device').waitFor()
  assert.equal(await page.evaluate(() => window.capture.reads), 0)
  assert.equal(await modal.getByRole('alert').count(), 0)
  await click('Reconstruct on device')
  await page.locator('.sf-building [aria-label="Photogrammetry"]').waitFor()
  assert.equal(await modal.count(), 0)
  assert.ok(await page.evaluate(() => window.capture.reads > 1))
  const auto = (await backup()).exterior
  assert.equal(auto.stats.source, 'realitykit')
  assert.equal(auto.stats.accepted, 16)
  assert.equal(auto.stats.triangles, 12)
  assert.deepEqual(auto.warnings, [])
  await click('Undo')
  await page.locator('.sf-building [aria-label="Exterior photos"]').waitFor()
  assert.ok(!(await backup()).exterior)
  await open()
  await click('Reconstruct on device')
  await modal.getByText('Inspect the roof edge before merging.').waitFor()
  assert.ok(await button('Merge with interior').isDisabled())
  await modal.getByRole('checkbox').check()
  await click('Merge with interior')
  await page.locator('.sf-building [aria-label="Photogrammetry"]').waitFor()
  assert.deepEqual((await backup()).exterior.warnings, ['Inspect the roof edge before merging.'])
  await click('Undo')
  await page.locator('.sf-building [aria-label="Exterior photos"]').waitFor()
  await open()
  await click('Reconstruct on device')
  await modal.getByRole('alert').waitFor()
  await click('Close', modal)
  await open()
  const before = await page.evaluate(() => window.capture.reads)
  await click('Retry alignment')
  await modal.getByRole('alert').waitFor()
  assert.equal(await page.evaluate(() => window.capture.reads), before)
  assert.equal(await page.evaluate(() => window.capture.calls), 4)
  await click('Close', modal)
  await open()
  await click('Discard capture')
  await button('Retry alignment').waitFor({ state: 'detached' })
  await click('Close', modal)
  assert.ok(!(await backup()).exterior)
  assert.deepEqual(errors, [])
  console.log(
    'Passed offline native bridge cancellation, automatic registration, preserved measurements, undo, warning review and retry',
  )
} finally {
  await browser.close()
}
