import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rect } from '../src/geometry.js'
import { item, newFloor, room } from '../src/model.js'
import {
  bearing,
  buildingModel,
  elevation,
  frameBuilding,
  placeLabels,
  stack,
} from '../src/building.js'
import { buildStorey, surfaceFinish } from '../src/sceneWorld.js'

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + ' != ' + y)
const lower = () =>
  newFloor('Street', [
    { ...room('living', rect(-7, 1, 7, 5)), height: 3.1 },
    room('office', rect(0, 1, 4, 5)),
  ])
const upper = () => newFloor('Loft', [room('bedroom', rect(-3, -2, 8, 7))])

test('storeys retain shared XY coordinates and use the tallest ceiling for the next elevation', () => {
  const ground = lower(),
    loft = upper()
  const model = buildingModel([ground, newFloor('Empty'), loft])
  assert.equal(model.levels.length, 2)
  assert.equal(model.levels[1].index, 2)
  assert.equal(model.levels[0].area, 55)
  assert.equal(model.levels[1].area, 56)
  near(model.levels[1].elevation, 5.8)
  assert.deepEqual(model.extent, { x: -7, y: -2, w: 12, d: 8, cx: -1, cy: 2 })
  const exploded = stack(model, { active: loft.id, gap: 4 })
  near(exploded.levels[1].base, 13.8)
  near(exploded.height, 16.5)
  const assembled = stack(model, { active: loft.id, gap: 0 })
  near(assembled.height, 8.5)
  const solo = stack(model, { active: loft.id, isolated: true, gap: 4 })
  assert.equal(solo.levels.length, 1)
  assert.equal(solo.levels[0].floor, loft)
  near(solo.levels[0].base, 0)
  near(solo.levels[0].elevation, 5.8)
  near(solo.height, 2.7)
  near(solo.extent.cx, 1)
})

test('duplicate plans share geometry despite unrelated IDs, names and photos', () => {
  const a = lower(),
    b = lower(),
    c = lower(),
    d = lower()
  b.rooms[0].name = 'Different name'
  b.rooms[0].notes = [{ photo: 'local attachment' }]
  c.rooms[0].finish = 'linen'
  d.rooms[0].items = [item('bed', -2, 3)]
  const { levels } = buildingModel([a, b, c, d])
  assert.equal(levels[0].model, levels[1].model)
  assert.notEqual(levels[0].model, levels[2].model)
  assert.notEqual(levels[0].model, levels[3].model)
})

test('initial camera fits the stacked and exploded model between controls on phones and desktops', () => {
  const model = buildingModel([lower(), upper()])
  for (const gap of [0, 1, model.gap, model.gap * 2]) {
    const layout = stack(model, { gap })
    for (const [w, h] of [
      [320, 520],
      [390, 680],
      [560, 350],
      [820, 660],
      [1440, 900],
    ]) {
      const { scale, dx, dy, top, bottom } = frameBuilding(layout, w, h)
      const box = layout.extent
      for (const l of layout.levels)
        for (const p of l.model.points)
          for (const z of [l.base, l.base + l.height]) {
            const x = p.x - box.cx,
              y = p.y - box.cy
            const u = (x * Math.cos(bearing) - y * Math.sin(bearing)) * scale + w / 2 + dx
            const v =
              ((x * Math.sin(bearing) + y * Math.cos(bearing)) * Math.sin(elevation) -
                (z - layout.height / 2) * Math.cos(elevation)) *
                scale +
              h / 2 +
              dy
            assert.ok(u > 40 && u < w)
            assert.ok(v > top && v < h - bottom)
          }
    }
  }
})

test('labels stay legible in a near-vertical orbit and the active floor always remains available', () => {
  const anchors = Array.from({ length: 50 }, (_, id) => ({ id, y: 80 + id * 0.1 }))
  const frame = { top: 70, bottom: 112, compact: true }
  for (const active of [0, 25, 49]) {
    const visible = placeLabels(anchors, active, frame, 500)
    assert.ok(visible.some((l) => l.id === active))
    for (const [i, p] of visible.entries()) {
      assert.ok(p.center >= frame.top && p.center <= 500 - frame.bottom)
      if (i) assert.ok(p.center - visible[i - 1].center >= 37)
    }
  }
})

test('storey clones reuse finite mesh buffers and leave cutaway selection independent', () => {
  const floor = lower()
  floor.rooms[0].items = [item('table', -2, 3)]
  const { walls } = buildingModel([floor]).levels[0].model
  const group = buildStorey(floor.rooms, walls, { surface: () => undefined }, false)
  const other = group.clone()
  other.getObjectByName('full').visible = false
  assert.ok(group.getObjectByName('full').visible)
  assert.equal(group.getObjectByName('slab').geometry, other.getObjectByName('slab').geometry)
  assert.equal(group.getObjectByName('ceilings').children.length, 0)
  group.traverse((object) => {
    if (object.isMesh) {
      assert.ok(object.geometry.attributes.position.array.every(Number.isFinite))
      object.geometry.dispose()
      object.material.dispose()
    }
  })
})

test('an explicit flooring finish overrides the default room type', () => {
  assert.equal(surfaceFinish({ kind: 'living' }), 'oak')
  assert.equal(surfaceFinish({ kind: 'bathroom' }), 'stone')
  for (const finish of ['oak', 'walnut', 'ash', 'stone', 'slate', 'linen'])
    assert.equal(surfaceFinish({ kind: 'kitchen', finish }), finish)
})
