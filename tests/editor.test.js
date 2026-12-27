import test from 'node:test'
import assert from 'node:assert/strict'
import { sample, newProject, room, readProject, newFloor, item } from '../src/model.js'
import {
  pt,
  area,
  perimeter,
  inside,
  center,
  edges,
  dist,
  projectOn,
  commonLength,
  wallArea,
  validPoly,
  overlaps,
  rect,
  freePin,
  areaText,
  lengthText,
  fitsOpening,
} from '../src/geometry.js'
import {
  scaleRoom,
  attach,
  dragRoom,
  snapPoint,
  roomError,
  nearestWall,
  placeOpening,
} from '../src/operations.js'
import { breakdown, sampleEstimate } from '../src/costing.js'

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + ' != ' + y)
test('sample covers the complete footprint, no overlapping rooms, all openings fit', () => {
  const floor = sample().floors[0]
  for (const r of floor.rooms) assert.equal(roomError(r, floor.rooms), '', r.name)
  near(
    floor.rooms.reduce((s, r) => s + area(r.points), 0),
    13.8 * 8.4,
  )
})
test('areas remain stable with large translated coordinates', () => {
  near(area(rect(1e8, -1e8, 0.3, 0.5)), 0.15)
  near(perimeter(rect(1e8, 1e8, 7.32, 6.11)), 26.86)
  assert.equal(areaText(0.3048 ** 2, 'ft'), '1.0 ft²')
  assert.equal(lengthText(0.3048, 'ft'), '1.00 ft')
})
test('self-crossing, zero length and folded segments are rejected', () => {
  for (const p of [
    [pt(0, 0), pt(1, 1), pt(0, 1), pt(2, 0)],
    [...rect(0, 0, 1, 1), pt(0, 0)],
    [pt(0, 0), pt(2, 0), pt(1, 0), pt(0, 3)],
  ])
    assert.ok(!validPoly(p))
})
test('concave containment, coincident boundaries and narrow overlaps', () => {
  const ell = [pt(0, 0), pt(6, 0), pt(6, 2), pt(2, 2), pt(2, 5), pt(0, 5)]
  assert.ok(inside(center(ell), ell))
  assert.equal(overlaps(ell, rect(2, 2, 2, 2)), false)
  assert.equal(overlaps(ell, rect(2, 1.999, 2, 2)), true)
  assert.ok(overlaps(ell, ell))
  assert.ok(overlaps(ell, rect(1, 0.2, 1, 1)))
  assert.ok(!overlaps(rect(0, 0, 1, 1), rect(1, 1, 1, 1)))
})
test('partially shared diagonal openings and reversed wall directions', () => {
  near(commonLength([pt(1, 1), pt(5, 5)], [pt(2, 2), pt(0, 0)]), Math.SQRT2)
  near(commonLength([pt(0, 0), pt(1, 0)], [pt(2, 0), pt(3, 0)]), 0)
})
test('snap by edge and move all dependent objects', () => {
  const r = room('office', rect(0, 0, 2, 2))
  r.items.push(item('desk', 1, 1))
  r.notes.push({ x: 1, y: 0.3 })
  r.label = pt(0.6, 0.7)
  const q = attach(room('living', rect(-5, -5, 2, 3)), [r])
  const m = dragRoom(r, [q, r], 4.03, 1.03, 0.05)
  near(m.items[0].x, 5)
  near(m.notes[0].x, 5)
  near(m.label.x, 4.6)
  assert.equal(roomError(m, [q, r]), '')
  assert.deepEqual(snapPoint(pt(2.03, 2.01), [r], 0.06), pt(2, 2))
  const small = scaleRoom(m, 1, 1)
  near(area(small.points), 1)
  near(small.items[0].x, 4.5)
})
test('reject duplicate openings across two owner rooms', () => {
  const [a, b] = [0, 4].map((x) => room('office', rect(x, 0, 4, 4)))
  a.openings = [placeOpening(nearestWall(pt(4, 2), [a]), 'door')]
  const o = placeOpening(nearestWall(pt(4, 2), [b]), 'window')
  assert.ok(!fitsOpening(b, o, [a, b]))
  near(wallArea(a, { rooms: [a, b] }), wallArea(b, { rooms: [a, b] }))
})
test('keeps backup projects independent and rejects unsafe external resources', () => {
  const p = sample(),
    f = p.floors[0]
  assert.notEqual(p.id, readProject(p).id)
  f.underlay = { x: 0, y: 0, w: 4, h: 3, src: 'https://example.invalid/image.jpg' }
  assert.throws(() => readProject(p))
  delete f.underlay
  f.rooms[1].id = f.rooms[0].id
  assert.throws(() => readProject(p))
})
test('malformed walls, dimensions and expired references are handled', () => {
  const p = sample()
  p.floors[0].rooms[0].openings[0].edge = 1.5
  assert.throws(() => readProject(p))
  const q = sample()
  q.floors[0].rooms[0].points[0].x = NaN
  assert.throws(() => readProject(q))
  assert.throws(() => readProject({ ...q, floors: [] }))
})
test('automatic note pins stay inside the room and clear of labels and previous pins', () => {
  const r = room('office', rect(0, 0, 5, 3))
  for (let i = 0; i < 5; i++) {
    const p = freePin(r)
    assert.ok(inside(p, r.points))
    assert.ok(dist(p, center(r.points)) > 1)
    assert.ok(r.notes.every((q) => dist(p, q) > 0.55))
    r.notes.push(p)
  }
})
test('128 varied floor plans survive measurement, window placement, estimation and backup', () => {
  let seed = 547
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let i = 0; i < 128; i++) {
    const w = 2 + 7 * rand(),
      d = 2 + 6 * rand(),
      x = 40 * rand() - 20,
      y = 40 * rand() - 20
    const a = room('living', rect(x, y, w, d)),
      b = attach(room('kitchen', rect(0, 0, w / 2, d)), [a])
    const f = newFloor('Floor ' + i, [a, b]),
      p = newProject('Plan ' + i)
    p.floors = [f]
    const wall = nearestWall(pt(x + w - 0.02, y + d / 2), [a])
    a.openings.push(
      placeOpening(wall, 'door'),
      placeOpening(nearestWall(pt(x + w / 2, y), [a]), 'window'),
    )
    assert.equal(roomError(a, f.rooms), '')
    near(wallArea(a, f), 2 * (w + d) * a.height - 0.9 * 2.1 - 1.5 * 1.2)
    near(wallArea(b, f), 2 * (w / 2 + d) * b.height - 0.9 * 2.1)
    const probe = pt(x + w * rand(), y + d * rand())
    const slow = f.rooms.flatMap((r) => edges(r.points)).map((e) => projectOn(probe, ...e).distance)
    near(nearestWall(probe, f.rooms).distance, Math.min(...slow))
    p.estimate = sampleEstimate(p.floors)
    const restored = readProject(JSON.parse(JSON.stringify(p)))
    assert.equal(breakdown(p).total, breakdown(restored).total)
    assert.deepEqual(p.floors, restored.floors)
  }
})
