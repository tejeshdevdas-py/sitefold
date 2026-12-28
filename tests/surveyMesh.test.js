import test from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { alderHouse } from '../src/exteriorExample.js'
import { readProject } from '../src/model.js'
import { identity, meshMismatch, reconstructionMode, surveyInput } from '../src/surveyMesh.js'
import { photoBatch } from '../src/reconstruct.js'
import { buildingModel } from '../src/building.js'
import { addExterior } from '../src/exteriorGeometry.js'
import { readExterior, withoutTextures } from '../src/exterior.js'

const encode = (arr) => Buffer.from(arr.buffer).toString('base64')
const header =
  'data:image/jpeg;base64,' +
  Buffer.from([255, 216, 255, 192, 0, 11, 8, 16, 0, 16, 0, 1, 1, 17, 0, 255, 217]).toString('base64')
function fixture() {
  return {
    version: 2,
    positions: encode(Float32Array.of(0, 0, 0, 4, 0, 0, 4, 5, 0, 0, 6, 0, 4, 7, 0, 4, 6, 0)),
    indices: encode(Uint32Array.of(0, 1, 2, 3, 4, 5)),
    uv: encode(new Uint16Array(12)),
    atlas: header,
    stats: { photos: 25, cameras: 23, points: 1000, voxel: 0.06, residual: 0.012, confidence: 0.85 },
    bounds: [0, 0, 12.8, 8, 5.6],
    matrix: identity,
    alternatives: [],
    warnings: ['Inspect coverage.'],
  }
}
test('detailed model backups preserve scale without allowing paths or shear', () => {
  const input = fixture()
  input.stats = { source: 'sitefold', accepted: 243, photos: 246, confidence: 0.87, residual: 0.051 }
  input.detail = {
    id: '12345678-4455-4a2d-b1ef-098765432101',
    triangles: 1518250,
    pixels: 3192000000,
    views: 243,
    maxWidth: 8064,
    maxHeight: 6048,
    bytes: 2521203241,
    sections: [{ low: 0, high: 5.6, walls: [[0, 0, 0, -1, 12.8]] }],
    fit: [22, 0, 0, 13, 0, 22, 0, 23, 0, 0, 22, 11, 0, 0, 0, 1],
  }
  const read = (overrides) => readExterior({ ...input, detail: { ...input.detail, ...overrides } })
  assert.deepEqual(read({ path: 'file:///test' }).detail, input.detail)
  assert.equal(reconstructionMode(read({}).detail), 'Original resolution')
  assert.equal(read({}).stats.triangles, 2)
  for (const item of [
    { id: '../secret' },
    { views: 243.4 },
    { triangles: 0 },
    { pixels: 1 },
    { compact: 1 },
    { compact: 'false' },
    { compact: null },
    { reprojection: -0.01 },
    { reprojection: 3.01 },
    { reprojection: NaN },
    { reprojection: Infinity },
    { reprojection: '0' },
    { reprojection: null },
    { sections: [{ low: 0, high: 5.6, walls: [[0, 0, 0, -1, Infinity]] }] },
    { sections: [{ low: 0, high: 5.6, walls: [[0, 0, 0, 0, 12.8]] }] },
    { sections: [{ low: 1, high: 5.6, walls: [] }] },
    { fit: [1, 1, ...identity.slice(2)] },
    { fit: [-1, ...identity.slice(1)] },
  ])
    assert.throws(() => read(item))
})
test('native resolution and camera fit survive project backups independently', () => {
  const project = alderHouse()
  const detail = {
    id: '12345678-4455-4a2d-b1ef-098765432101',
    triangles: 420000,
    pixels: 38400000,
    views: 20,
    maxWidth: 1600,
    maxHeight: 1200,
    bytes: 25780000,
    sections: [{ low: 0, high: 5.6, walls: [[0, 0, 0, -1, 12.8]] }],
    fit: identity,
  }
  const stats = { source: 'sitefold', accepted: 20, photos: 20, confidence: 0.94, residual: 0.02 }
  for (const fields of [
    { compact: true },
    { reprojection: 0.63 },
    { compact: false, reprojection: 0 },
    { compact: true, reprojection: 3 },
  ]) {
    const exterior = { ...fixture(), stats, detail: { ...detail, ...fields } }
    const result = readProject(JSON.parse(JSON.stringify({ ...project, exterior })))
    assert.deepEqual(result.exterior.detail, exterior.detail)
    assert.equal(
      reconstructionMode(result.exterior.detail),
      fields.compact ? 'Compact' : 'Original resolution',
    )
  }
})
test('reconstruction metadata survives backup, untrusted fields are discarded', () => {
  const source = alderHouse()
  const mesh = fixture()
  const p = readProject({
    ...source,
    exterior: { ...mesh, path: 'private', stats: { ...mesh.stats, triangles: -1 } },
  })
  assert.equal(p.exterior.stats.triangles, 2)
  assert.equal(p.exterior.path, undefined)
  assert.deepEqual(p.floors, readProject(source).floors)
  assert.equal(meshMismatch(p.exterior, p.floors), false)
  p.floors[0].rooms[0].height += 1
  assert.equal(meshMismatch(p.exterior, p.floors), true)
})
test('untrusted mesh arrays, transforms, stats and remote images are rejected before rendering', () => {
  const data = fixture()
  for (const invalid of [
    { atlas: 'https://example.org/a.jpg' },
    { uv: '' },
    { indices: encode(Uint32Array.of(0, 1, 99, 3, 4, 5)) },
    { matrix: Array(16).fill(0) },
    { matrix: [...identity.slice(0, 15), NaN] },
    { warnings: [12] },
    { positions: encode(new Float32Array(18).fill(Infinity)) },
    { stats: { ...data.stats, cameras: 99 } },
    { indices: 'A'.repeat(6400004) },
  ]) {
    assert.throws(() => readExterior({ ...data, ...invalid }))
  }
})
test('privacy export keeps measured mesh without an image, supports hiding roof and separating floors', async () => {
  const data = readExterior(fixture())
  const safe = withoutTextures(data)
  assert.equal(safe.atlas, null)
  assert.equal(data.atlas, header)
  const model = buildingModel(alderHouse().floors)
  for (const roof of [false, true]) {
    const layers = model.levels.map(() => new Group())
    const installed = addExterior(model, layers, safe, { roof })
    assert.equal(await installed.ready, true)
    const mesh = layers[0].getObjectByName('Survey exterior')
    assert.equal(mesh.geometry.attributes.uv, undefined)
    assert.equal(mesh.material.map, null)
    assert.equal(!!layers[0].getObjectByName('Survey roof'), roof)
    installed.show(true, true, false)
    assert.ok(!installed.deck.visible)
    installed.show(true, false, true)
    assert.ok(installed.deck.visible)
    if (roof) assert.equal(layers[0].getObjectByName('Survey roof').visible, false)
    installed.dispose()
  }
})
test('desktop request includes measurements and image bytes without notes, addresses or filenames', async () => {
  const project = alderHouse()
  const files = Array.from({ length: 6 }, () => new File(['jpeg'], 'private_name_front.jpg'))
  const body = await photoBatch(files, project.floors, 'draft').arrayBuffer()
  const size = new DataView(body).getUint32(0, true)
  const info = new TextDecoder().decode(new Uint8Array(body, 4, size))
  assert.doesNotMatch(info, /private|address|notes|client|items|name|Alder/)
  const manifest = JSON.parse(info)
  assert.deepEqual(manifest.floors, JSON.parse(JSON.stringify(surveyInput(project.floors))))
  assert.equal(
    manifest.floors[0].rooms[0].openings[0].edge,
    project.floors[0].rooms[0].openings[0].edge,
  )
  assert.equal(manifest.photos[0].side, 'front')
  assert.equal(body.byteLength, 4 + size + 24)
  assert.throws(() => photoBatch(files.slice(1), project.floors, 'draft'))
})
