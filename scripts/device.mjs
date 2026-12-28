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
            const detail =
              state.calls === 2
                ? {
                    id: '23405060-a3b4-4474-ae30-201010101010',
                    triangles: 420000,
                    pixels: 30720000,
                    views: 16,
                    maxWidth: 1600,
                    maxHeight: 1200,
                    bytes: 25780000,
                    compact: true,
                    reprojection: 0.42,
                  }
                : state.calls === 5
                  ? {
                      id: '10302040-a3b4-4474-ae30-201010101010',
                      triangles: 2870000,
                      pixels: 1650000000,
                      views: 168,
                      maxWidth: 8064,
                      maxHeight: 6048,
                      bytes: 357932941,
                      compact: false,
                      reprojection: 0,
                    }
                  : undefined
            const frame = { ...mesh }
            // A valid but unusable model tests recovery without another camera pass.
            if (state.calls === 4) {
              const flat = new Float32Array(
                Uint8Array.from(atob(mesh.positions), (c) => c.charCodeAt(0)).buffer,
              )
              for (let i = 1; i < flat.length; i += 3) flat[i] = 0
              frame.positions = btoa(String.fromCharCode(...new Uint8Array(flat.buffer)))
            }
            bytes = new TextEncoder().encode(
              JSON.stringify({
                ...frame,
                atlas,
                warnings,
                photos: detail?.views ?? 16,
                skipped: 0,
                detail,
              }),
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
        sitefoldDetail: { postMessage: async ({ id }) => !!id && !state.missing },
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
  assert.equal(auto.stats.source, 'sitefold')
  assert.equal(auto.detail.compact, true)
  assert.equal(auto.detail.reprojection, 0.42)
  assert.equal(auto.stats.accepted, 16)
  assert.equal(auto.stats.triangles, 12)
  assert.deepEqual(auto.warnings, [])
  await open()
  await modal.getByText('Compact', { exact: true }).waitFor()
  await modal.getByText('0.42 px', { exact: true }).waitFor()
  await click('Close', modal)
  await click('Export GLB')
  await modal.getByLabel(/Use detailed mesh · Compact/).waitFor()
  await modal.getByLabel('Embed exterior photos').check()
  await modal.getByText(/Compact textures/).waitFor()
  await click('Cancel', modal)
  await click('Undo')
  await page.locator('.sf-building [aria-label="Exterior photos"]').waitFor()
  assert.ok(!(await backup()).exterior)
  await open()
  await click('Reconstruct on device')
  await modal.getByText('Inspect the roof edge before merging.').waitFor()
  assert.equal(await modal.getByText(/Camera fit/).count(), 0)
  assert.ok(await button('Merge with interior').isDisabled())
  await modal.getByRole('checkbox').check()
  await click('Merge with interior')
  await page.locator('.sf-building [aria-label="Photogrammetry"]').waitFor()
  const legacy = (await backup()).exterior
  assert.equal(legacy.stats.source, 'realitykit')
  assert.deepEqual(legacy.warnings, ['Inspect the roof edge before merging.'])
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
  await open()
  await click('Reconstruct on device')
  await page.locator('.sf-building [aria-label="Photogrammetry"]').waitFor()
  const master = (await backup()).exterior
  assert.equal(master.detail.views, 168)
  assert.equal(master.detail.compact, false)
  assert.equal(master.detail.reprojection, 0)
  assert.equal(master.detail.triangles, 2870000)
  assert.equal(master.stats.triangles, 12)
  assert.equal(master.stats.source, 'sitefold')
  const m = master.detail.fit
  const origin = [6, -2, 1, 1]
  for (let i = 0; i < 3; i++)
    assert.ok(Math.abs(origin.reduce((t, v, j) => t + m[i * 4 + j] * v, 0)) < 0.03)
  await open()
  await modal.getByText('Original resolution', { exact: true }).waitFor()
  await modal.getByText('0.00 px', { exact: true }).waitFor()
  await click('Close', modal)
  await click('Export GLB')
  await modal.getByLabel(/Use detailed mesh · Original resolution/).waitFor()
  await modal.getByLabel('Embed exterior photos').check()
  await click('Export detailed model')
  await modal.waitFor({ state: 'detached' })
  const exportRequest = await page.evaluate(() => window.shared)
  assert.deepEqual(exportRequest.detail.fit, m)
  assert.deepEqual(exportRequest.detail.sections, master.detail.sections)
  const [section] = master.detail.sections
  assert.equal(section.low, 0)
  assert.equal(section.high, 3)
  assert.equal(section.walls.length, 6)
  assert.deepEqual(section.walls[0], [0, 0, 0, -1, 10])
  assert.equal(exportRequest.detail.id, master.detail.id)
  assert.equal(exportRequest.detail.textures, true)
  assert.equal(exportRequest.detail.roof, true)
  const payload = Buffer.from(exportRequest.base64, 'base64')
  const gltf = JSON.parse(payload.toString('utf8', 20, 20 + payload.readUInt32LE(12)))
  assert.ok(gltf.nodes.length > 0 && !gltf.nodes.some((n) => n.name === 'Survey exterior'))
  await page.evaluate(() => {
    window.capture.missing = true
  })
  await click('Export GLB')
  await modal.getByText('Preview only.', { exact: false }).waitFor()
  await button('Export preview').waitFor()
  await click('Cancel', modal)
  assert.deepEqual(errors, [])
  console.log(
    'Passed offline native bridge cancellation, automatic registration, preserved measurements, undo, warning review and retry',
  )
} finally {
  await browser.close()
}
