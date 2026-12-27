import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rect, pt, dist } from '../src/geometry.js'
import { sample, room, item, furniture } from '../src/model.js'
import { wallSegments, navigable, inside, entrance, bounds } from '../src/sceneGeometry.js'
import { kit, furnish } from '../src/furniture.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' should equal ' + b)

test('a short wall shares one doorway with a long adjoining room', () => {
  const long = room('living', rect(0, 0, 3, 5))
  const short = room('kitchen', rect(3, 1, 4, 2))
  short.openings = [{ edge: 3, t: 0.6, type: 'door', width: 0.8 }]
  for (const pair of [
    [long, short],
    [short, long],
  ]) {
    const walls = wallSegments(pair)
    const common = walls.filter(({ a, b }) => a.x === 3 && b.x === 3)
    const doors = common.filter((wall) => wall.type === 'door')
    assert.equal(doors.length, 1)
    near(dist(doors[0].a, doors[0].b), 0.8)
    near(
      common.reduce((sum, { a, b }) => sum + dist(a, b), 0),
      5,
    )
    assert.ok(navigable(pt(2.99, 1.8), pair, walls))
    assert.ok(navigable(pt(3.01, 1.8), pair, walls))
    assert.ok(!navigable(pt(3.01, 2.45), pair, walls))
  }
})

test('diagonal passage cuts through both sides and windows block walking', () => {
  const a = room('bedroom', [pt(0, 0), pt(5, 0), pt(5, 5)])
  const b = room('office', [pt(0, 0), pt(5, 5), pt(0, 5)])
  b.openings = [{ edge: 0, t: 0.5, type: 'passage', width: 1.38 }]
  const rooms = [a, b]
  assert.ok(navigable(pt(2.5, 2.5), rooms, wallSegments(rooms)))
  b.openings[0].type = 'window'
  const walls = wallSegments(rooms)
  assert.ok(!navigable(pt(2.5, 2.5), rooms, walls))
  assert.ok(!navigable(pt(-1, 2), rooms, walls))
  assert.equal(walls.filter((s) => s.type === 'window').length, 1)
})

test('the sample rooms all have navigable starting points', () => {
  const rooms = sample().floors[0].rooms
  const walls = wallSegments(rooms)
  for (const r of rooms) {
    const p = entrance(r)
    assert.ok(inside(p, r), r.name)
    assert.ok(navigable(p, rooms, walls), r.name)
    assert.ok(Number.isFinite(p.yaw))
  }
})

test('concave rooms spawn inside and avoid a rotated cabinet', () => {
  const hall = room('hall', [pt(0, 0), pt(4, 0), pt(4, 1), pt(1, 1), pt(1, 4), pt(0, 4)])
  hall.items.push(item('wardrobe', 0.5, 2.5, 90, 2.8, 0.94))
  const p = entrance(hall)
  assert.ok(inside(p, hall))
  assert.ok(p.y < 1)
})

test('walking avoids rotated tall cabinets but a flat rug stays passable', () => {
  const r = room('office', rect(0, 0, 6, 6))
  r.items.push(item('wardrobe', 3, 3, 45, 2.6, 0.6), item('fridge', 1, 1), item('rug', 2, 4))
  const walls = wallSegments([r])
  assert.ok(!navigable(pt(3.75, 3.75), [r], walls))
  assert.ok(!navigable(pt(1, 1), [r], walls))
  assert.ok(navigable(pt(2, 4), [r], walls))
})

test('large plan extents do not hit the JS function argument limit', () => {
  const points = Array.from({ length: 180000 }, (_, i) => pt(i, -i))
  const box = bounds(points)
  assert.equal(box.w, 179999)
  assert.equal(box.d, 179999)
})

test('all catalog assets render as finite geometry in one packed mesh', () => {
  const parts = kit()
  for (const [i, type] of Object.keys(furniture).entries()) {
    furnish(parts, item(type, i * 4, 0, i * 17), 2.7)
  }
  const mesh = parts.finish()
  const { position, normal, color } = mesh.geometry.attributes
  assert.ok(position.array.every(Number.isFinite))
  assert.ok(normal.array.every(Number.isFinite))
  assert.equal(normal.count, position.count)
  assert.equal(color.count, position.count)
  assert.equal(color.normalized, true)
  assert.equal(color.array.BYTES_PER_ELEMENT, 1)
  mesh.geometry.dispose()
  mesh.material.dispose()
})

test('oversized fixture dimensions do not multiply detailing without bound', () => {
  for (const kind of ['wardrobe', 'dining', 'sofa']) {
    const batch = kit()
    furnish(batch, item(kind, 0, 0, 0, 10000, 2), 2.7)
    const mesh = batch.finish()
    assert.ok(mesh.geometry.attributes.position.count < 60000, kind)
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
})
