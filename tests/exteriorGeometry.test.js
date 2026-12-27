import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Group, Raycaster, Vector3 } from 'three'
import { dist, rect } from '../src/geometry.js'
import { newFloor, room } from '../src/model.js'
import { buildingModel } from '../src/building.js'
import { transformFloor } from '../src/stairAlignment.js'
import { addExterior, exteriorWalls } from '../src/exteriorGeometry.js'
import { exportBuildingGLB } from '../src/buildingExport.js'
import { withoutTextures } from '../src/exterior.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' != ' + b)
const box = (x = 0, y = 0, w = 10, d = 8) => room('hall', rect(x, y, w, d))
const floors = (...rooms) => [newFloor('Ground', rooms)]
const gable = { type: 'gable', axis: 'x', overhang: 0.25, rise: 2.5, hip: 0.24 }
function build(floors, roof = gable, faces = {}, angle = 0) {
  const model = buildingModel(floors)
  const layers = model.levels.map((l) => {
    const layer = new Group()
    layer.position.y = l.elevation
    return layer
  })
  const finish = addExterior(model, layers, { angle, roof, faces })
  for (const layer of layers) layer.updateMatrixWorld(true)
  return { ...finish, layers }
}
function hit(mesh, x, y, z, dx = 0, dy = -1, dz = 0) {
  return new Raycaster(new Vector3(x, y, z), new Vector3(dx, dy, dz)).intersectObject(mesh, true)[0]
}
const above = (mesh, x, z) => hit(mesh, x, 40, z)?.point.y

test('outer walls split at a partial shared edge and at each exposed opening', () => {
  const a = box(),
    b = box(10, 2, 4, 4)
  a.openings = [
    { edge: 1, type: 'window', width: 1.2, t: 0.125 },
    { edge: 1, type: 'door', width: 0.85, t: 0.5 },
  ]
  const wall = exteriorWalls([a, b])
  near(
    wall.reduce((total, w) => total + dist(w.a, w.b), 0),
    44,
  )
  assert.equal(wall.filter((w) => w.type === 'door').length, 0)
  const window = wall.filter((w) => w.type === 'window')
  assert.equal(window.length, 1)
  near(window[0].a.y, 0.4)
  near(window[0].b.y, 1.6)
  assert.equal(window[0].side, 'right')
  assert.ok(!wall.some((w) => w.a.x === 10 && w.b.x === 10 && w.a.y >= 2 && w.b.y <= 6))
})

test('wall skins retain a continuous projection across storeys and leave the measured doorway open', () => {
  const room = box()
  room.openings = [
    { edge: 2, type: 'door', width: 1.2, t: 0.5 },
    { edge: 2, type: 'passage', width: 0.9, t: 0.8 },
  ]
  // No DOM is needed to inspect placement and UVs before texture decoding.
  const scene = build([...floors(room), ...floors(box())], gable, { front: { src: 'pending' } })
  const [a, b] = scene.layers
  const front = a.getObjectByName('wall front')
  const door = a.getObjectByName('door front')
  assert.equal(hit(front, 5, 1, 20, 0, 0, -1), undefined)
  assert.equal(hit(a, 2, 1, 20, 0, 0, -1), undefined)
  assert.equal(hit(door, 5, 1, 0, 0, 0, 1), undefined)
  const insert = hit(door, 5, 1, 20, 0, 0, -1)
  near(insert.uv.x, 0.5)
  near(insert.uv.y, 1 / 5.4)
  near(hit(front, 5, 2.4, 20, 0, 0, -1).uv.y, 2.4 / 5.4)
  near(hit(b, 5, 3.8, 20, 0, 0, -1).uv.y, 3.8 / 5.4)
  scene.show(false, true)
  assert.equal(a.getObjectByName('Exterior').visible, false)
  assert.equal(scene.deck.visible, true)
  scene.show(true, false)
  assert.equal(a.getObjectByName('Exterior').visible, true)
  assert.equal(scene.deck.visible, false)
})

test('all four exterior projections read left to right after rotating a building', () => {
  const angle = 37,
    radians = (angle * Math.PI) / 180
  const rotate = (x, z) => [
    x * Math.cos(radians) - z * Math.sin(radians),
    x * Math.sin(radians) + z * Math.cos(radians),
  ]
  const level = transformFloor(floors(box())[0], { turn: angle })
  const faces = Object.fromEntries(
    ['front', 'right', 'back', 'left'].map((side) => [side, { src: 'pending' }]),
  )
  const {
    layers: [layer],
  } = build([level], gable, faces, angle)
  for (const [side, x, z, dx, dz] of [
    ['front', 3, 20, 0, -1],
    ['back', 7, -20, 0, 1],
    ['left', -20, 2.4, 1, 0],
    ['right', 20, 5.6, -1, 0],
  ]) {
    const [u, v] = rotate(x, z),
      [a, b] = rotate(dx, dz)
    const result = hit(layer.getObjectByName('wall ' + side), u, 1, v, a, 0, b)
    near(result.uv.y, 1 / 2.7)
    assert.ok(Math.abs(result.uv.x - 0.3) < 0.01)
  }
})

test('gables on either axis have the specified ridge, overhang, fascia and outward UVs', () => {
  for (const axis of ['x', 'y']) {
    const { deck } = build(floors(box()), { ...gable, axis })
    const bound = new Box3().setFromObject(deck, true)
    near(bound.max.y, 5.2)
    near(bound.min.x, -0.331)
    near(bound.max.z, 8.331)
    near(above(deck, 5, 4), 5.2)
    near(axis === 'x' ? above(deck, 1, 4) : above(deck, 5, 1), 5.2)
    assert.ok(deck.getObjectByName('fascia'))
    assert.ok(deck.getObjectByName('soffit'))
    const end = deck.getObjectByName(axis === 'x' ? 'gable right' : 'gable front')
    const uv = end.geometry.attributes.uv
    const peak = Array.from({ length: uv.count }, (_, i) => i).find((i) => uv.getY(i) > 0.999)
    near(uv.getX(peak), 0.5)
  }
})

test('hip, pyramid, shallow pitches and flat decks are finite at shared ridge edges', () => {
  for (const roof of [
    { ...gable, type: 'hip' },
    { ...gable, type: 'hip', hip: 0.5 },
    { ...gable, rise: 0.05 },
    { ...gable, type: 'flat', rise: 0 },
  ]) {
    const { deck } = build(floors(box()), roof)
    const peak = above(deck, 5, 4)
    near(peak, 2.7 + (roof.rise || 0.144))
    if (roof.type === 'hip') {
      assert.ok(above(deck, 0, 4) < peak)
      assert.equal(deck.children.filter((c) => c.name.startsWith('slope ')).length, 4)
      assert.ok(!deck.children.some((c) => c.name.startsWith('gable ')))
    }
    for (const { geometry } of deck.children) {
      const { normal, position, uv } = geometry.attributes
      assert.ok(position.array.every(Number.isFinite))
      assert.ok(uv.array.every((v) => Number.isFinite(v) && v >= -1e-5 && v <= 1.00001))
      for (let i = 0; i < normal.count; i++)
        near(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)), 1)
    }
  }
})

test('recesses, disconnected wings, balconies and an interior courtyard stay uncovered', () => {
  const rooms = [
    box(0, 0, 10, 2),
    box(0, 2, 2, 4),
    box(8, 2, 2, 4),
    box(0, 6, 10, 2),
    box(15, 0, 4, 4),
    box(15, 4, 2, 4),
  ]
  rooms.push(room('balcony', rect(17, 4, 2, 4)))
  const { deck } = build(floors(...rooms))
  for (const [x, z] of [
    [5, 4],
    [12, 3],
    [18, 7],
  ])
    assert.equal(above(deck, x, z), undefined)
  for (const [x, z] of [
    [1, 1],
    [9, 4],
    [5, 7],
    [16, 5],
  ])
    assert.ok(above(deck, x, z) > 2.7)
})

test('malformed or remote exterior sources never reach a browser image element', async (t) => {
  const original = globalThis.Image
  let requests = 0
  globalThis.Image = class {
    set src(value) {
      requests++
      this.onerror()
    }
  }
  t.after(() => {
    if (original) globalThis.Image = original
    else delete globalThis.Image
  })
  const config = {
    angle: 0,
    faces: { front: { src: 'https://example.invalid/photo.jpg', slope: 'file:///tmp/x' } },
    roof: gable,
  }
  await assert.rejects(exportBuildingGLB(floors(box()), { exterior: config }), /decoded/)
  const clean = withoutTextures(config)
  const result = build(floors(box()), clean.roof, clean.faces)
  assert.equal(await result.ready, true)
  assert.ok(result.deck.getObjectByName('slope front'))
  assert.equal(requests, 0)
})
