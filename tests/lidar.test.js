import test from 'node:test'
import assert from 'node:assert/strict'
import { area, bounds, dist, edges, openingLine, pt, rect, signed } from '../src/geometry.js'
import { newProject, readProject } from '../src/model.js'
import { parseLidar } from '../src/lidar.js'

const near = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' should equal ' + expected)
const wall = (a, b) => ({ a, b, height: 2.8, confidence: 'high' })
const door = (a, b) => ({ a, b, type: 'door', confidence: 'high' })
const chair = (x, y) => ({ type: 'chair', x, y, w: 0.6, d: 0.7, angle: 0, confidence: 'medium' })
function scan(points = rect(0, 0, 6, 4)) {
  return {
    format: 'sitefold-lidar',
    version: 1,
    units: 'm',
    name: 'Measured room',
    floors: [points],
    walls: edges(points).map(([a, b]) => wall(a, b)),
    openings: [],
    objects: [],
  }
}

function roundTrip(room) {
  const project = newProject('Survey')
  project.floors[0].rooms = [room]
  const decoded = readProject(JSON.parse(JSON.stringify(project)))
  assert.deepEqual(decoded.floors[0].rooms[0], room)
}

test('align a rotated translated room, openings and furniture in the same frame', () => {
  const rotate = (x, y) => pt(883 + x * 0.8 - y * 0.6, -217 + x * 0.6 + y * 0.8)
  const raw = scan(
    rect(0, 0, 6, 4)
      .map(({ x, y }) => rotate(x, y))
      .reverse(),
  )
  raw.openings = [door(rotate(2, 0.03), rotate(1, 0.03))]
  raw.objects = [
    { ...chair(0, 0), ...rotate(3, 2), angle: (Math.atan2(0.6, 0.8) * 180) / Math.PI + 15 },
  ]
  const saved = structuredClone(raw)
  const { room, source, lowConfidence, warnings } = parseLidar(raw, {
    kind: 'office',
    name: '  Study  ',
  })
  assert.equal(source, 'floor')
  assert.equal(lowConfidence, 0)
  assert.deepEqual(warnings, [])
  assert.equal(room.name, 'Study')
  assert.equal(room.kind, 'office')
  near(signed(room.points), 24)
  near(bounds(room.points).x, 0)
  near(bounds(room.points).y, 0)
  near(bounds(room.points).w, 6)
  near(bounds(room.points).d, 4)
  near(room.height, 2.8)
  near(room.items[0].x, 3)
  near(room.items[0].y, 2)
  near(room.items[0].angle, 15)
  const [a, b] = openingLine(room, room.openings[0])
  near(a.x, 1)
  near(a.y, 0)
  near(b.x, 2)
  near(b.y, 0)
  assert.deepEqual(raw, saved)
  roundTrip(room)
})

test('retain measured orientation on request while normalizing the origin', () => {
  const raw = scan([pt(11, 7), pt(14, 11), pt(10, 14), pt(7, 10)])
  raw.objects = [{ ...chair(10.5, 10.5), angle: -30 }]
  const { room } = parseLidar(raw, { align: false })
  assert.deepEqual(room.points, [pt(4, 0), pt(7, 4), pt(3, 7), pt(0, 3)])
  assert.equal(room.items[0].angle, 330)
  assert.equal(room.name, raw.name)
  assert.equal(room.kind, 'other')
  assert.equal(room.items[0].x, 3.5)
  roundTrip(room)
})

test('preserve dimensions and heading through both axes and every quadrant', () => {
  for (let angle = -180; angle <= 180; angle += 15) {
    const theta = (angle * Math.PI) / 180
    const c = Math.cos(theta),
      s = Math.sin(theta)
    const transform = (x, y) => pt(300 + x * c - y * s, -110 + x * s + y * c)
    const raw = scan(rect(0, 0, 8, 2).map((p) => transform(p.x, p.y)))
    raw.objects = [{ ...chair(0, 0), ...transform(4, 1), angle }]
    raw.openings = [door(transform(1, 0), transform(2, 0))]
    for (const floors of [raw.floors, []]) {
      const { room } = parseLidar({ ...raw, floors })
      near(bounds(room.points).w, 8)
      near(bounds(room.points).d, 2)
      near(room.items[0].x, 4)
      near(room.items[0].y, 1)
      near(Math.sin((room.items[0].angle * Math.PI) / 180), 0)
      near(room.openings[0].width, 1)
      roundTrip(room)
    }
  }
})

test('reconstruct a shuffled concave wall loop with reversed segments and small survey gaps', () => {
  const raw = scan([pt(0, 0), pt(6, 0), pt(6, 2), pt(4, 2), pt(4, 4), pt(0, 4)])
  raw.floors = []
  const [a, b, c, d, e, f] = raw.walls
  raw.walls = [wall(c.b, c.a), f, wall(d.b, d.a), b, e, a]
  raw.walls[0].b = pt(5.98, 2)
  const { room, source, warnings } = parseLidar(raw)
  assert.equal(source, 'walls')
  assert.equal(room.points.length, 6)
  assert.ok(area(room.points) > 19.9 && area(room.points) < 20.1)
  assert.match(warnings.join(' '), /joined/)
  roundTrip(room)
})

test('refuse open, branching, disconnected or crossing walls without guessing an enclosure', () => {
  const raw = scan()
  raw.floors = []
  const extra = scan(rect(8, 0, 4, 4))
  assert.throws(() => parseLidar({ ...raw, walls: raw.walls.slice(1) }), /close/)
  assert.throws(() => parseLidar({ ...raw, walls: [...raw.walls, raw.walls[0]] }), /corner/)
  assert.throws(() => parseLidar({ ...raw, walls: [...extra.walls, ...raw.walls] }), /separate/)
  const bow = scan([pt(0, 0), pt(4, 3), pt(0, 3), pt(4, 0)])
  assert.throws(() => parseLidar({ ...bow, floors: [] }), /outline/)
  assert.throws(() => parseLidar({ ...raw, walls: [] }), /scan a floor/i)
  assert.throws(() => parseLidar({ ...raw, walls: [...raw.walls, null] }), /wall/)
})

test('do not silently extend walls or project distant openings past survey tolerances', () => {
  const raw = scan()
  raw.floors = []
  raw.walls[0].b = pt(5.94, 0)
  raw.openings = [door(pt(1, 0.15), pt(2, 0.15)), door(pt(3, 0.16), pt(4, 0.16))]
  const { room, warnings } = parseLidar(raw)
  assert.equal(room.openings.length, 1)
  assert.match(warnings.join(' '), /6 cm/)
  raw.walls[0].b = pt(5.93, 0)
  assert.throws(() => parseLidar(raw), /close/)
})

test('honor measured floor even with missing wall data and never replace an invalid floor with a box', () => {
  const raw = scan()
  raw.walls = []
  raw.floors[0].push(pt(0, 0))
  const { room, warnings } = parseLidar(raw)
  assert.equal(room.points.length, 4)
  assert.equal(room.height, 2.7)
  assert.match(warnings.join(' '), /height/)
  assert.throws(() => parseLidar({ ...scan(), floors: [[]] }), /outline/)
  assert.throws(
    () => parseLidar({ ...scan(), floors: [rect(0, 0, 3, 4), rect(4, 4, 2, 2)] }),
    /one room/,
  )
  assert.throws(() => parseLidar(scan(rect(0, 0, 300, 3))), /200 m/)
  assert.throws(() => parseLidar(scan(rect(0, 0, 0.05, 3))), /10 cm/)
})

test('use a median ceiling height, flag variation and count low-confidence measurements', () => {
  const raw = scan()
  raw.walls.forEach((w, i) => {
    w.height = [2.6, 2.8, 5, Infinity][i]
  })
  raw.walls[0].confidence = 'low'
  raw.openings = [{ ...door(pt(1, 0), pt(2, 0)), confidence: 'low' }]
  raw.objects = [{ ...chair(2, 2), confidence: 'low' }]
  const { room, warnings, lowConfidence } = parseLidar(raw)
  assert.equal(room.height, 2.8)
  assert.equal(room.items.length, 1)
  assert.equal(room.openings.length, 1)
  assert.equal(lowConfidence, 3)
  assert.match(warnings.join(' '), /vary/)
  assert.match(warnings.join(' '), /low-confidence/)
  const wallsOnly = parseLidar(raw, { includeOpenings: false, includeObjects: false })
  assert.deepEqual(wallsOnly.room.items, [])
  assert.deepEqual(wallsOnly.room.openings, [])
  assert.equal(wallsOnly.lowConfidence, 1)
})

test('project onto a single perimeter edge, prefer confidence and skip malformed or conflicting openings', () => {
  const raw = scan([pt(0, 0), pt(2, 0), pt(6, 0), pt(6, 4), pt(0, 4)])
  raw.openings = [
    { ...door(pt(1, 0), pt(2, 0)), confidence: 'low' },
    { ...door(pt(1.5, 0.04), pt(3, 0.03)), type: 'window' },
    { ...door(pt(6, 1), pt(6, 3)), type: 'passage' },
    door(pt(0, 1.5), pt(0, 0.5)),
    door(pt(2, 1), pt(4, 1)),
    door(pt(-0.1, 0), pt(0.8, 0)),
    door(pt(3, 0), pt(3.1, 0)),
    door(pt(0.1, 0), pt(0, 0.15)),
    door(pt(0, 1), pt(NaN, 1)),
    { ...door(pt(0, 3), pt(0, 4)), type: 'unknown' },
    null,
  ]
  const { room, warnings } = parseLidar(raw)
  assert.deepEqual(
    room.openings.map((o) => o.type),
    ['window', 'passage', 'door'],
  )
  near(room.openings[0].width, 1.5)
  near(room.openings[0].t, 0.375)
  near(dist(...openingLine(room, room.openings[1])), 2)
  assert.match(warnings.join(' '), /Skipped 8/)
  roundTrip(room)
})

test('allow flush contact but skip rotated protrusions, invalid dimensions, unknown types and bad positions', () => {
  const raw = scan()
  raw.objects = [
    chair(0.3, 2),
    { ...chair(0.3, 2), angle: 45 },
    chair(7, 10),
    { ...chair(1, 1), w: 0 },
    { ...chair(1, 1), d: 1e28 },
    { ...chair(1, 1), angle: NaN },
    { ...chair(2, 1), type: 'unknown' },
    { ...chair(2, 1), type: '__proto__' },
    { ...chair(2, 1), type: 'constructor' },
    null,
  ]
  const { room, warnings } = parseLidar(raw)
  assert.equal(room.items.length, 1)
  assert.match(warnings.join(' '), /Skipped 4 unrecognized/)
  assert.match(warnings.join(' '), /Skipped 5 objects/)
  roundTrip(room)
})

test('catch a narrow wall notch even if the centre and all four fixture corners are inside', () => {
  const raw = scan([pt(0, 0), pt(4, 0), pt(4, 2), pt(4.5, 2), pt(4.5, 0), pt(6, 0), pt(6, 4), pt(0, 4)])
  raw.objects = [{ ...chair(3, 2), type: 'rug', w: 5, d: 2 }, chair(1, 1)]
  const { room } = parseLidar(raw)
  assert.deepEqual(
    room.items.map((a) => a.type),
    ['chair'],
  )
  roundTrip(room)
})

test('bound collection sizes, coordinates and options before model construction', () => {
  const raw = scan()
  for (const bad of [
    null,
    42,
    '',
    [],
    {},
    { ...raw, version: '1' },
    { ...raw, format: 'room' },
    { ...raw, units: 'ft' },
    { ...raw, name: 24 },
    { ...raw, walls: Array(201) },
    { ...raw, openings: Array(301) },
    { ...raw, objects: Array(501) },
    { ...raw, floors: [Array(202)] },
    { ...raw, floors: [[null, ...raw.floors[0]]] },
    { ...raw, floors: [rect(10001, 0, 4, 4)] },
    { ...raw, openings: 'invalid' },
  ])
    assert.throws(() => parseLidar(bad), Error)
  assert.throws(() => parseLidar(raw, { kind: '__proto__' }), /type/)
  assert.throws(() => parseLidar(raw, null), /options/)
  assert.throws(() => parseLidar(raw, { align: 'false' }), /options/)
  assert.throws(() => parseLidar(raw, { name: 4 }), /options/)
  const { room } = parseLidar(raw, { name: 'a'.repeat(220) })
  assert.equal(room.name.length, 160)
  roundTrip(room)
})
