import test from 'node:test'
import assert from 'node:assert/strict'
import { compareBounds, compareLayouts, wallDifference } from '../src/comparison.js'
import { pt, rect } from '../src/geometry.js'

function floor() {
  const door = { id: 'door', type: 'door', edge: 0, t: 0.5, width: 0.8, flip: false }
  const chair = { id: 'chair', type: 'chair', x: 1, y: 2, angle: 0, w: 0.8, d: 0.5 }
  return {
    rooms: [
      {
        id: 'a',
        name: 'Room',
        kind: 'living',
        color: '#ececec',
        height: 2.7,
        points: rect(0, 0, 4, 4),
        openings: [door],
        items: [chair],
      },
    ],
    dimensions: [{ id: 'measure', a: pt(0, 0), b: pt(4, 4) }],
  }
}

test('match rooms by ID across duplicate names, reordered corners and incidental field edits', () => {
  const base = floor()
  const after = floor()
  const room = after.rooms[0]
  room.points.push(room.points.shift())
  room.openings[0].edge = 3
  room.items[0].x += 0.0001
  room.items[0].angle = 360
  room.notes = [{ text: 'Check ceiling' }]
  after.dimensions[0] = { id: 'measure', a: pt(4, 4), b: pt(0, 0) }
  after.underlay = { src: 'preview' }
  const before = structuredClone(after)
  const report = compareLayouts(base, after)
  assert.deepEqual(report.rooms, [])
  assert.deepEqual(report.dimensions, [])
  assert.deepEqual(after, before)
  const other = { ...room, id: 'b', items: [], openings: [], points: rect(4, 0, 4, 4) }
  after.rooms.unshift(other)
  assert.deepEqual(
    compareLayouts(base, after).rooms.map((r) => [r.id, r.status]),
    [['b', 'added']],
  )
  after.rooms.pop()
  assert.deepEqual(
    compareLayouts(base, after).rooms.map((r) => [r.id, r.status]),
    [
      ['b', 'added'],
      ['a', 'removed'],
    ],
  )
})

test('retain named finish, room metadata and label changes even when area does not change', () => {
  const after = floor()
  Object.assign(after.rooms[0], {
    name: 'Den',
    color: '#ffffff',
    height: 3.1,
    label: pt(1, 1),
    finish: 'ash',
  })
  const result = compareLayouts(floor(), after)
  assert.deepEqual(result.rooms[0].changes, ['name', 'finish', 'height', 'color', 'label'])
  assert.deepEqual(result.before, result.after)
  const restored = floor()
  restored.rooms[0].kind = 'office'
  assert.ok(compareLayouts(after, restored).rooms[0].changes.includes('kind'))
  assert.ok(compareLayouts(after, restored).rooms[0].changes.includes('finish'))
})

test('track physical opening centers across a wall stretch and distinguish translations', () => {
  const after = floor()
  const room = after.rooms[0]
  room.points = rect(0, 0, 8, 4)
  room.openings[0].t = 0.25
  const report = compareLayouts(floor(), after)
  assert.deepEqual(report.rooms[0].changes, ['reshaped'])
  assert.deepEqual(report.rooms[0].openings, [])
  assert.equal(report.before.area, 16)
  assert.equal(report.after.area, 32)
  room.points = rect(2, 0, 4, 4)
  Object.assign(room.openings[0], { t: 0.5, flip: true, width: 1.2 })
  const [moved] = compareLayouts(floor(), after).rooms
  assert.deepEqual(moved.changes, ['moved'])
  assert.deepEqual(moved.openings[0].changes, ['moved', 'resized', 'flipped'])
})

test('count conversions, item edits and measurement changes separately from room changes', () => {
  const after = floor()
  const room = after.rooms[0]
  room.openings[0].type = 'passage'
  room.openings.push({ ...room.openings[0], id: 'win', edge: 2, type: 'window' })
  Object.assign(room.items[0], { y: 2.5, w: 1.4, angle: 270 })
  after.dimensions[0].b = pt(2, 3)
  const report = compareLayouts(floor(), after)
  assert.deepEqual(report.after, { area: 16, rooms: 1, door: 0, window: 1, passage: 1, items: 1 })
  assert.deepEqual(report.rooms[0].changes, [])
  assert.deepEqual(report.rooms[0].items[0].changes, ['moved', 'resized', 'rotated'])
  assert.deepEqual(
    report.rooms[0].openings.map((o) => o.changes),
    [['replaced'], ['added']],
  )
  assert.deepEqual(report.dimensions[0].changes, ['changed'])
  const empty = { rooms: [], dimensions: [] }
  const gone = compareLayouts(after, empty)
  assert.equal(gone.rooms[0].status, 'removed')
  assert.deepEqual(gone.rooms[0].items[0].changes, ['removed'])
  assert.deepEqual(gone.dimensions[0].changes, ['removed'])
  assert.deepEqual(gone.after, { area: 0, rooms: 0, door: 0, window: 0, passage: 0, items: 0 })
})

test('fit includes both plans, measurements and rotated item bounds', () => {
  const a = floor(),
    b = floor()
  a.rooms[0].points = rect(-4, 0, 4, 4)
  b.dimensions[0].a = pt(6, -2)
  Object.assign(b.rooms[0].items[0], { x: 2, y: 4, w: 4, d: 2, angle: 90 })
  const combined = compareBounds(a, b)
  assert.deepEqual(combined, { x: -4, y: -2, w: 10, d: 8, r: 6, b: 6 })
  assert.ok(compareBounds(null, { rooms: [], dimensions: [] }).w > 0)
})

test('wall highlights omit common wall segments, including split edges and partial overlaps', () => {
  const a = rect(0, 0, 4, 4)
  const b = rect(0, 0, 6, 4)
  assert.deepEqual(wallDifference(a, b), [[pt(4, 0), pt(4, 4)]])
  assert.deepEqual(wallDifference(b, a), [
    [pt(4, 0), pt(6, 0)],
    [pt(6, 0), pt(6, 4)],
    [pt(6, 4), pt(4, 4)],
  ])
  assert.deepEqual(wallDifference(a, [a[0], pt(1, 0), pt(3, 0), ...a.slice(1)]), [])
  assert.equal(wallDifference(b, []).length, 4)
})
