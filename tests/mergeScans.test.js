import test from 'node:test'
import assert from 'node:assert/strict'
import {
  area,
  bounds,
  commonLength,
  edges,
  mix,
  openingLine,
  overlaps,
  pt,
  rect,
  signed,
} from '../src/geometry.js'
import { item, newProject, readProject, room } from '../src/model.js'
import { mergeScans } from '../src/mergeScans.js'

// Each scan has its own measured origin. Openings use side and distance along
// the face (from the left or top) so the fixture does not use model edge IDs.
function scan(name, faces = [], { x = 0, y = 0, w = 6, d = 4 } = {}) {
  const polygon = rect(x, y, w, d)
  const openings = faces.map(([side, at, width = 0.9, type = 'door']) => {
    const point = (t) =>
      side === 'left' || side === 'right'
        ? pt(x + (side === 'right' ? w : 0), y + t)
        : pt(x + t, y + (side === 'bottom' ? d : 0))
    return { type, a: point(at - width / 2), b: point(at + width / 2), confidence: 'high' }
  })
  return {
    format: 'sitefold-lidar',
    version: 1,
    units: 'm',
    name,
    floors: [polygon],
    walls: edges(polygon).map(([a, b]) => ({ a, b, height: 2.7, confidence: 'high' })),
    openings,
    objects: [],
  }
}

const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' should equal ' + expected)

function checkFloor(result, anchors = []) {
  assert.equal(typeof result.needsReview, 'boolean')
  const rooms = [...anchors, ...result.rooms]
  for (const [i, r] of rooms.entries()) {
    assert.ok(signed(r.points) > 0, r.name + ' must stay clockwise')
    for (const other of rooms.slice(0, i))
      assert.equal(overlaps(r.points, other.points), false, r.name + ' overlaps ' + other.name)
  }
  const project = newProject('Walkthrough')
  project.floors[0].rooms = rooms
  const saved = JSON.parse(JSON.stringify(project))
  // Reload also checks identifier uniqueness and overlapping shared openings.
  assert.deepEqual(readProject(saved).floors[0].rooms, saved.floors[0].rooms)
}

function existingHall() {
  const hall = room('hall', rect(-8, 10, 6, 4), 'Existing hall')
  hall.openings = [{ id: 'doorToNewRoom', type: 'door', edge: 1, t: 0.5, width: 0.9, flip: true }]
  hall.items = [item('chair', -5, 11)]
  hall.notes = [
    { id: 'note', title: 'Keep this', text: 'Outlet', x: -6, y: 12, status: 'Open', photo: '' },
  ]
  hall.finish = 'oak'
  return hall
}

test('accept one to twelve raw metre scans and normalize the first without a join', () => {
  const first = scan('First', [], { x: 13, y: -7 })
  assert.throws(() => mergeScans([]))
  assert.throws(() => mergeScans(Array.from({ length: 13 }, (_, i) => scan('Room ' + i))))
  assert.throws(() => mergeScans([{ ...first, units: 'ft' }]))
  const result = mergeScans([first])
  assert.equal(result.rooms.length, 1)
  assert.deepEqual(result.unplaced, [])
  assert.deepEqual(result.joins, [])
  const box = bounds(result.rooms[0].points)
  near(box.x, 0)
  near(box.y, 0)
  near(area(result.rooms[0].points), 24)
  checkFloor(result)
  const full = mergeScans(Array.from({ length: 12 }, (_, i) => scan('Room ' + i)))
  assert.equal(full.unplaced.length, 11)
})

test('rotate a scan through a measured doorway, preserve headings and windows, and keep one door', () => {
  const hall = scan('Hall', [['right', 2]], { x: 21, y: -8 })
  const study = scan(
    'Study',
    [
      ['top', 2, 0.98],
      ['bottom', 2, 1.4, 'window'],
    ],
    { x: -7, y: 4, w: 4, d: 3 },
  )
  study.objects = [{ x: -6, y: 6, w: 0.8, d: 0.6, angle: 30, type: 'chair', confidence: 'high' }]
  const scans = [hall, study]
  const original = structuredClone(scans)
  const result = mergeScans(scans)
  assert.deepEqual(scans, original)
  assert.deepEqual(result.unplaced, [])
  assert.equal(result.joins.length, 1)
  assert.equal(result.rooms.length, 2)
  const [a, b] = result.rooms
  const box = bounds(b.points)
  near(box.x, 6)
  near(box.y, 0)
  near(box.w, 3)
  near(box.d, 4)
  assert.equal(b.items.length, 1)
  near(b.items[0].x, 8)
  near(b.items[0].y, 3)
  near((b.items[0].angle + 360) % 360, 300)
  const doors = [...a.openings, ...b.openings].filter((o) => o.type === 'door')
  assert.equal(doors.length, 1)
  const win = b.openings.find((o) => o.type === 'window')
  assert.ok(win)
  const [p, q] = openingLine(b, win)
  near(p.x, 9)
  near(q.x, 9)
  near(mix(p, q, 0.5).y, 2)
  checkFloor(result)
})

test('retry a previously unreachable room through a passage and return source order', () => {
  const result = mergeScans([
    scan('Entry', [['right', 2]]),
    scan('Lounge', [['left', 2, 1.7, 'passage']], { x: 100, y: -33, w: 7 }),
    scan('Unrelated'),
    scan(
      'Hall',
      [
        ['left', 2],
        ['right', 2, 1.7, 'passage'],
      ],
      { x: -60, y: 27, w: 5 },
    ),
  ])
  assert.deepEqual(
    result.rooms.map((r) => r.name),
    ['Entry', 'Lounge', 'Hall'],
  )
  assert.deepEqual(result.unplaced, [2])
  assert.equal(result.joins.length, 2)
  near(bounds(result.rooms[1].points).x, 11)
  near(bounds(result.rooms[2].points).x, 6)
  assert.deepEqual(result.rooms.flatMap((r) => r.openings.map((o) => o.type)).sort(), [
    'door',
    'passage',
  ])
  checkFloor(result)
})

test('two matching contacts on one wall imply one placement with no duplicate apertures', () => {
  const a = scan('Entry', [
    ['right', 0.85, 0.85],
    ['right', 2.8, 1.45, 'passage'],
  ])
  const b = scan('Dining', [
    ['left', 0.85, 0.85],
    ['left', 2.8, 1.45, 'passage'],
  ])
  const result = mergeScans([a, b])
  assert.deepEqual(result.unplaced, [])
  assert.equal(result.joins.length, 1)
  assert.equal(result.rooms.length, 2)
  assert.equal(result.needsReview, false)
  assert.deepEqual(result.rooms.flatMap((r) => r.openings.map((o) => o.type)).sort(), [
    'door',
    'passage',
  ])
  checkFloor(result)
})

test('independent origins, adjacent walls, windows and incompatible door widths are not evidence of a match', () => {
  const result = mergeScans([
    scan('Entry', [
      ['right', 2],
      ['top', 3, 1.3, 'window'],
    ]),
    scan('Window only', [['bottom', 3, 1.3, 'window']], { y: -4 }),
    scan('Blank', [], { x: 6.1 }),
    scan('Too wide', [['left', 2, 1.4]]),
  ])
  assert.deepEqual(
    result.rooms.map((r) => r.name),
    ['Entry'],
  )
  assert.deepEqual(
    [...result.unplaced].sort((a, b) => a - b),
    [1, 2, 3],
  )
  assert.equal(result.joins.length, 0)
  checkFloor(result)
})

test('a shared tracking frame closes a 10 cm wall gap without losing the along-wall offset', () => {
  const result = mergeScans(
    [scan('Original', [], { x: 13, y: -7 }), scan('Next', [], { x: 19.1, y: -6.4, w: 5, d: 3 })],
    { sharedFrame: true },
  )
  assert.deepEqual(result.unplaced, [])
  assert.equal(result.joins.length, 1)
  assert.equal(result.rooms.length, 2)
  const [a, b] = result.rooms
  const first = bounds(a.points),
    second = bounds(b.points)
  near(second.x, first.r)
  near(second.y - first.y, 0.6)
  near(area(b.points), 15)
  const shared = edges(a.points).flatMap((one) => edges(b.points).map((two) => commonLength(one, two)))
  near(Math.max(...shared), 3)
  checkFloor(result)
})

test('append at an existing door without moving or copying existing rooms and their field data', () => {
  const anchors = [existingHall()]
  const saved = structuredClone(anchors)
  const study = scan('Study', [['left', 2]], { x: 32, y: 67, w: 5 })
  const result = mergeScans([study], { anchors })
  assert.deepEqual(anchors, saved)
  assert.equal(result.joins.length, 1)
  assert.deepEqual(result.unplaced, [])
  assert.deepEqual(
    result.rooms.map((r) => r.name),
    ['Study'],
  )
  const box = bounds(result.rooms[0].points)
  near(box.x, -2)
  near(box.y, 10)
  assert.equal(result.rooms[0].openings.length, 0)
  checkFloor(result, anchors)
})

test('preserve the full shared wall and off-centre door at every half degree of rotation', () => {
  const capture = scan('Studio', [['left', 1.5]])
  for (let degrees = 0; degrees < 360; degrees += 0.5) {
    const theta = (degrees * Math.PI) / 180,
      c = Math.cos(theta),
      s = Math.sin(theta)
    const rotate = (x, y) => pt(12 + c * x - s * y, -7 + s * x + c * y)
    const outline = rect(0, 0, 6, 4).map(({ x, y }) => rotate(x, y))
    const hall = room('hall', outline, 'Angled hall')
    hall.openings = [{ id: 'slanted', type: 'door', edge: 1, t: 0.375, width: 0.9, flip: false }]
    const saved = structuredClone(hall)
    const result = mergeScans([capture], { anchors: [hall] })
    assert.deepEqual(hall, saved)
    assert.deepEqual(result.unplaced, [], 'Spurious overlap at ' + degrees + '°')
    assert.equal(result.rooms.length, 1)
    const studio = result.rooms[0]
    near(area(studio.points), 24)
    const wall = [rotate(6, 0), rotate(6, 4)]
    near(Math.max(...edges(studio.points).map((edge) => commonLength(wall, edge))), 4)
    checkFloor(result, [hall])
  }
})

test('reject a geometrically matching door if placement would cross an occupied room', () => {
  const anchors = [existingHall(), room('office', rect(-1, 11, 2, 2), 'Occupied')]
  const saved = structuredClone(anchors)
  const result = mergeScans([scan('Extension', [['left', 2]])], { anchors })
  assert.deepEqual(result.rooms, [])
  assert.deepEqual(result.unplaced, [0])
  assert.deepEqual(result.joins, [])
  assert.deepEqual(anchors, saved)
  checkFloor(result, anchors)
})

test('equally plausible doors on opposite walls require review', () => {
  const result = mergeScans([
    scan('Hall', [
      ['left', 2],
      ['right', 2],
    ]),
    scan('Office', [['left', 2]]),
  ])
  assert.equal(result.needsReview, true)
  assert.equal(result.rooms.length + result.unplaced.length, 2)
  assert.equal(result.joins.length, result.rooms.length - 1)
  checkFloor(result)
})

test('a matching door cannot silently validate contradictory passages on the same contact', () => {
  const result = mergeScans([
    scan('Entry', [
      ['right', 1],
      ['right', 2.3, 0.8, 'passage'],
    ]),
    scan('Kitchen', [
      ['left', 1],
      ['left', 3.4, 0.8, 'passage'],
    ]),
  ])
  assert.equal(result.needsReview, true)
  checkFloor(result)
})

test('uncertain observations on either side require review even for a unique fit', () => {
  for (const index of [0, 1]) {
    const pair = [scan('Room A', [['right', 2]]), scan('Room B', [['left', 2]])]
    pair[index].openings[0].confidence = 'low'
    const result = mergeScans(pair)
    assert.deepEqual(result.unplaced, [])
    assert.equal(result.needsReview, true)
    checkFloor(result)
  }
})

test('a room ending partway across a window cannot snap at a nearby matching door', () => {
  const result = mergeScans([
    scan('Entry', [
      ['right', 1],
      ['right', 2.1, 1, 'window'],
    ]),
    scan('Pantry', [['left', 1]], { d: 2 }),
  ])
  assert.deepEqual(result.unplaced, [1])
  assert.equal(result.joins.length, 0)
  checkFloor(result)
})

test('check both sides of the doorway width tolerance before joining', () => {
  for (const width of [0.78, 1.02, 0.77, 1.03]) {
    const result = mergeScans([scan('Hall', [['right', 2, 0.9]]), scan('Studio', [['left', 2, width]])])
    const compatible = width >= 0.78 && width <= 1.02
    assert.deepEqual(result.unplaced, compatible ? [] : [1])
    assert.equal(result.joins.length, compatible ? 1 : 0)
    assert.equal(result.needsReview, true)
    checkFloor(result)
  }
})

test('closing a four-room loop reconciles the last room with both of its neighbors', () => {
  const rooms = [
    scan('NW', [
      ['right', 2, 0.7],
      ['bottom', 3, 1.6],
    ]),
    scan('NE', [
      ['left', 2, 0.7],
      ['bottom', 3, 1],
    ]),
    scan('SW', [
      ['top', 3, 1.6],
      ['right', 2, 1.3],
    ]),
    scan('SE', [
      ['top', 3, 1],
      ['left', 2, 1.3],
    ]),
  ]
  for (const order of [
    [0, 1, 2, 3],
    [0, 3, 2, 1],
    [2, 1, 0, 3],
  ]) {
    const scans = order.map((i) => rooms[i])
    const result = mergeScans(scans)
    assert.deepEqual(result.unplaced, [])
    assert.deepEqual(
      result.rooms.map((r) => r.name),
      scans.map((r) => r.name),
    )
    assert.equal(result.joins.length, 3)
    assert.equal(result.needsReview, false)
    assert.equal(result.rooms.flatMap((r) => r.openings).length, 4)
    const box = bounds(result.rooms.flatMap((r) => r.points))
    near(box.w, 12)
    near(box.d, 8)
    checkFloor(result)
  }
})
