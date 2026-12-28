// Run between SurveyRowan --orbit and SurveyRowan --export on the same folder.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = process.argv[2]
assert.ok(root, 'Usage: node ios/Tests/SurveyFit.mjs <Rowan survey folder>')

// Capture the exact WebKit message consumed by SurveyPlacement. The bridge
// caches handlers at import time, so install them before loading the app.
let message
globalThis.location = { protocol: 'file:' }
globalThis.webkit = {
  messageHandlers: {
    sitefoldShare: {
      async postMessage(body) {
        message = body
        return true
      },
    },
  },
}
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
  async readAsDataURL(blob) {
    this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`
    this.onload()
  }
}

const { shareDetailedModel } = await import('../../src/native.js')
const { readProject } = await import('../../src/model.js')
const { unpackReconstruction, fitReconstruction } = await import('../../src/nativeSurface.js')
const { readExterior } = await import('../../src/exterior.js')
const { meshBuffers } = await import('../../src/surveyMesh.js')
const { exportBuildingGLB } = await import('../../src/buildingExport.js')

const { project } = JSON.parse(await readFile(join(root, 'Rowan-House.sitefold'), 'utf8'))
const { floors } = readProject(project)
const input = unpackReconstruction(await readFile(join(root, 'Master', 'preview.json')))
const data = new Uint8ClampedArray(await readFile(join(root, 'atlas.rgba')))
assert.equal(data.length, 1536 * 1536 * 4)
const fit = fitReconstruction(input, floors, { width: 1536, height: 1536, data })
const mesh = readExterior({ ...fit, atlas: input.atlas })
const { stats, detail, warnings } = mesh
console.log('Rowan fit', {
  fit: detail.fit,
  views: stats.accepted,
  confidence: stats.confidence,
  warnings,
  residualMetres: stats.residual,
  inputTriangles: input.faces.length / 3,
  previewTriangles: stats.triangles,
  detailedTriangles: detail.triangles,
})
assert.equal(stats.photos, 40)
assert.equal(stats.accepted, 40)
assert.equal(detail.views, 40)
assert.equal(floors.length, 2)
assert.ok(stats.triangles > 1000)
assert.ok(stats.residual < 0.2, 'Median wall gap must be under 20 cm')

const blob = await exportBuildingGLB(floors, { roof: false })
await shareDetailedModel(blob, 'Rowan-House.glb', mesh, true, true)
const placement = message.detail
assert.equal(placement.roof, true)
assert.equal(placement.textures, true)
assert.equal(placement.id, input.detail.id)
assert.equal(placement.sections.length, floors.length)
const interior = Buffer.from(message.base64, 'base64')
assert.deepEqual(interior, Buffer.from(await blob.arrayBuffer()))

// Check both the cropped preview and the transform sent for the full archive
// against the measured rectangular footprint. Count occupied strips along
// each wall to avoid treating a dense cluster at a corner as good coverage.
function checkWalls(label, vertices, m) {
  const support = Array.from({ length: 8 }, () => new Set())
  for (let i = 0; i < vertices.length; i += 3) {
    const a = vertices[i],
      b = vertices[i + 1],
      c = vertices[i + 2]
    const x = m[0] * a + m[1] * b + m[2] * c + m[3]
    const y = m[4] * a + m[5] * b + m[6] * c + m[7]
    const z = m[8] * a + m[9] * b + m[10] * c + m[11]
    if (y < 0 || y >= 5.6 || y % 2.8 < 0.3 || y % 2.8 > 2.5) continue
    const base = y < 2.8 ? 0 : 4
    if (x >= 0 && x < 12.8) {
      if (Math.abs(z) < 0.35) support[base].add(Math.floor(x / 1.28))
      if (Math.abs(z - 8) < 0.35) support[base + 1].add(Math.floor(x / 1.28))
    }
    if (z >= 0 && z < 8) {
      if (Math.abs(x) < 0.35) support[base + 2].add(Math.floor(z / 0.8))
      if (Math.abs(x - 12.8) < 0.35) support[base + 3].add(Math.floor(z / 0.8))
    }
  }
  const counts = support.map((s) => s.size)
  console.log(label, 'wall strips within 35 cm out of 10 per side', counts)
  assert.ok(
    counts.every((n) => n >= 5),
    `${label} misses a measured wall`,
  )
}
checkWalls('Preview', meshBuffers(mesh).vertices, placement.adjustment)
checkWalls('Archive fit', input.vertices, placement.fit)

// Inspect the actual exported scene and its metric extents. Rowan's two
// linked stair markers should produce one flight connecting the storeys.
assert.equal(interior.toString('ascii', 0, 4), 'glTF')
assert.equal(interior.readUInt32LE(4), 2)
assert.equal(interior.readUInt32LE(8), interior.length)
const glb = JSON.parse(interior.subarray(20, 20 + interior.readUInt32LE(12)))
const nodes = (ids) => ids.map((id) => glb.nodes[id])
const levels = nodes(glb.scenes[glb.scene].nodes)
assert.equal(levels.length, floors.length)
assert.equal(glb.nodes.filter((n) => n.name === 'Stair flight').length, 1)
assert.ok(!glb.nodes.some((n) => n.name === 'roof'))
for (const [i, level] of levels.entries()) {
  const children = nodes(level.children)
  const slab = children.find((n) => n.name === 'slab')
  const bounds = glb.accessors[glb.meshes[slab.mesh].primitives[0].attributes.POSITION]
  assert.ok(Math.abs(bounds.max[0] - bounds.min[0] - 12.8) < 1e-4)
  assert.ok(Math.abs(bounds.max[2] - bounds.min[2] - 8) < 1e-4)
  assert.ok(Math.abs((level.matrix?.[13] ?? 0) - i * 2.8) < 1e-4)
  const fixtures = nodes(children.find((n) => n.name === 'Furniture').children)
  const items = floors[i].rooms.flatMap((room) => room.items).filter((item) => item.type !== 'stairs')
  assert.deepEqual(fixtures.map((n) => n.name).sort(), items.map((item) => item.type).sort())
  assert.ok(fixtures.every((n) => glb.meshes[n.mesh]?.primitives.length))
}

await writeFile(join(root, 'interior.glb'), interior)
await writeFile(join(root, 'placement.json'), JSON.stringify(placement))
await writeFile(join(root, 'Rowan-Preview.sfmesh'), JSON.stringify(mesh))
