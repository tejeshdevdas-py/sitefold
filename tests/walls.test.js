import test from 'node:test'
import assert from 'node:assert/strict'
import { room, newFloor, newProject, readProject, sample, item } from '../src/model.js'
import { pt, rect, area, commonLength, openingLine, perimeter, inside } from '../src/geometry.js'
import { placeOpening, nearestWall, roomError } from '../src/operations.js'
import { wallGroup, moveWall, snapToWall, wallOffset } from '../src/walls.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b)
const box = (x, y, w, h) => room('office', rect(x, y, w, h))
const total = (rooms) => rooms.reduce((s, r) => s + area(r.points), 0)
const opening = (r, p, type = 'door') => r.openings.push(placeOpening(nearestWall(p, [r]), type))

test('parallel moves follow transitive partial neighbours and leave corner contacts alone', () => {
  const left = box(0, 0, 4, 6),
    top = box(4, 0, 3, 2),
    bottom = box(4, 2, 3, 4),
    outside = box(4, 6, 3, 1)
  const rooms = [left, top, bottom, outside]
  const original = structuredClone(rooms)
  const group = wallGroup(rooms, top.id, 3)
  assert.equal(group.linked.size, 3)
  const change = moveWall(group, 0.25)
  assert.equal(change.error, '')
  assert.equal(change.rooms[3], outside)
  near(total(change.rooms), total(rooms))
  near(area(change.rooms[0].points), 3.75 * 6)
  near(area(change.rooms[2].points), 3.25 * 4)
  assert.deepEqual(rooms, original)
})

test('a collinear point in one outline does not leave a kink or break its openings', () => {
  const r = room('office', [pt(0, 0), pt(2, 0), pt(4, 0), pt(4, 3), pt(0, 3)])
  opening(r, pt(1, 0), 'window')
  opening(r, pt(4, 2))
  const g = wallGroup([r], r.id, 0)
  assert.deepEqual([...g.linked.get(r)], [0, 1])
  const {
    rooms: [n],
    error,
  } = moveWall(g, 1)
  assert.equal(error, '')
  assert.deepEqual(n.points.slice(0, 3), [pt(0, -1), pt(2, -1), pt(4, -1)])
  assert.deepEqual(
    n.openings.map((o) => o.width),
    r.openings.map((o) => o.width),
  )
  near(commonLength(openingLine(n, n.openings[0]), [pt(0, -1), pt(2, -1)]), 1.5)
  near(commonLength(openingLine(n, n.openings[1]), openingLine(r, r.openings[1])), 0.9)
})

test('sloped partitions slide along adjoining walls and preserve the opening centre projection', () => {
  const a = room('kitchen', [pt(0, 0), pt(4, 0), pt(6, 4), pt(0, 4)])
  const b = room('bedroom', [pt(4, 0), pt(10, 0), pt(10, 4), pt(6, 4)])
  opening(b, pt(5, 2))
  const g = wallGroup([a, b], a.id, 1)
  const {
    rooms: [u, v],
    error,
  } = moveWall(g, 1)
  assert.equal(error, '')
  near(total([u, v]), 40)
  near(u.points[1].x, 4 + Math.sqrt(5) / 2)
  near(u.points[2].x, 6 + Math.sqrt(5) / 2)
  near(u.points[2].y, 4)
  near(v.points[0].x, u.points[1].x)
  const translated = openingLine(b, b.openings[0]).map((p) => pt(p.x + g.normal.x, p.y + g.normal.y))
  near(commonLength(translated, openingLine(v, v.openings[0])), 0.9)
  const back = moveWall(wallGroup([u, v], v.id, 3), 1)
  near(perimeter(back.rooms[0].points), perimeter(a.points))
})

test('overlap, collapse, door collision and stranded fixtures reject the entire edit', () => {
  const a = box(0, 0, 4, 3),
    b = box(4, 0, 3, 3),
    c = box(-3, 0, 2, 3)
  const rooms = [a, b, c]
  const g = wallGroup(rooms, a.id, 1)
  const rejects = (testGroup, amount, pattern) => {
    const result = moveWall(testGroup, amount)
    assert.match(result.error, pattern)
    assert.equal(result.rooms, rooms)
  }
  rejects(g, 3, /collapse/)
  rejects(g, -4.1, /collapse/)
  rejects(g, NaN, /valid/)
  rejects(wallGroup(rooms, a.id, 3), 1.2, /overlap/)
  opening(b, pt(4.55, 0))
  rejects(g, 0.25, /opening/)
  b.openings = []
  b.items = [item('chair', 4.2, 2)]
  rejects(g, 0.25, /furniture/)
  b.items = []
  a.notes = [pt(3.9, 1)]
  rejects(g, -0.25, /note/)
  a.notes = []
  b.label = pt(4.1, 1)
  const edit = moveWall(g, 0.25)
  assert.ok(inside(edit.rooms[1].label, edit.rooms[1].points))
  assert.equal(moveWall(g, 0).rooms, rooms)
})

test('a moving T junction cannot cut across a door owned by a stationary room', () => {
  const left = box(0, 0, 3, 3),
    right = box(3, 0, 3, 3),
    hall = box(0, 3, 6, 2)
  opening(hall, pt(2.3, 3))
  const rooms = [left, right, hall]
  const group = wallGroup(rooms, left.id, 1)
  assert.equal(moveWall(group, -0.2).error, '')
  assert.match(moveWall(group, -0.5).error, /cross an opening/)
  assert.equal(moveWall(group, -2).rooms, rooms)
})

test('offset snapping uses parallel supports, normal projection and a relative grid', () => {
  const a = box(0, 0, 3.54, 4),
    b = box(4.37, 5, 4, 2)
  const g = wallGroup([a, b], a.id, 1)
  const snap = wallOffset(g, pt(0.86, 3), 0.06)
  near(snap.offset, 0.83)
  near(snap.guide[1].y, 7)
  near(wallOffset(g, pt(0.862, 3)).offset, 0.862)
  near(wallOffset(g, pt(0.524, 3), 0.05).offset, 0.5)
  near(wallOffset(g, pt(0, 2), 0.2).offset, 0)
  const diagonal = room('office', [pt(0, 0), pt(4, 4), pt(0, 4)])
  const hit = snapToWall(pt(2, 2.035), [diagonal], [], 0.08)
  near(hit.point.x, hit.point.y)
  assert.ok(hit.guide)
  assert.equal(snapToWall(pt(2, 2.035), [diagonal], [], 0.01).guide, undefined)
})

test('sample walls and seeded partitions survive editing and backup without changing IDs', () => {
  const project = sample()
  const rooms = project.floors[0].rooms
  for (const r of rooms) {
    r.points.forEach((p, index) => {
      // The study wall is only 45 mm from the main bedroom door jamb.
      const next = moveWall(wallGroup(rooms, r.id, index), 0.025)
      assert.equal(next.error, '', r.name + ' ' + index)
      assert.deepEqual(
        next.rooms.map((r) => r.id),
        rooms.map((r) => r.id),
      )
      for (const n of next.rooms) assert.equal(roomError(n, next.rooms), '')
    })
  }
  for (let i = 0; i < 32; i++) {
    const w = 2 + 0.23 * i,
      h = 3 + 0.1 * i
    const left = box(-w, 0, w, h),
      right = box(0, 0, w, h)
    opening(left, pt(0, h / 2))
    const next = moveWall(wallGroup([left, right], left.id, 1), Math.sin(i))
    assert.equal(next.error, '')
    near(total(next.rooms), 2 * w * h)
    const floor = newFloor('Floor', next.rooms)
    const plan = { ...newProject('Measured'), floors: [floor] }
    assert.deepEqual(readProject(JSON.parse(JSON.stringify(plan))).floors, [floor])
  }
})
