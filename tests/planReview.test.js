import assert from 'node:assert/strict'
import test from 'node:test'
import { pt, rect } from '../src/geometry.js'
import { reviewProject } from '../src/planReview.js'

const opening = (edge, type = 'door', t = 0.5) => ({
  id: 'o' + edge,
  edge,
  type,
  t,
  width: 1,
  flip: false,
})
const piece = (x, y, w = 0.1, d = 0.1, angle = 0, type = 'desk') => ({
  id: 'piece',
  type,
  x,
  y,
  w,
  d,
  angle,
})
const room = (id, x = 0, y = 0, w = 4, h = 4) => ({
  id,
  name: 'Room ' + id,
  points: rect(x, y, w, h),
  openings: [],
  items: [],
})
const project = (...floors) => ({
  floors: floors.map((rooms, i) => ({ rooms, name: 'Level ' + i, id: 'f' + i })),
})
const findings = (...rooms) => reviewProject(project(rooms))
const kinds = (...rooms) => findings(...rooms).map((f) => f.kind)

test('a rotated footprint crossing the outline selects its item and respects flush edges', () => {
  const a = room('a')
  a.openings = [opening(0)]
  a.items = [piece(0.5, 2, 1, 1)]
  assert.deepEqual(findings(a), [])
  a.items[0].x = 0.495
  assert.deepEqual(findings(a), [])
  a.items[0].x = 0.55
  a.items[0].angle = 45
  const [outside] = findings(a)
  assert.equal(outside.kind, 'outside')
  assert.deepEqual(outside.selection, { room: 'a', item: 'piece' })
  a.items = [piece(9, 9)]
  assert.deepEqual(kinds(a), ['outside'])
})

test('a concave notch can cut a desk even with the centre and all four corners inside', () => {
  const a = room('a')
  a.points.splice(1, 0, pt(1, 0), pt(1, 1.5), pt(1.3, 1.5), pt(1.3, 0))
  a.openings = [opening(6)]
  a.items = [piece(2, 1, 3, 0.6)]
  assert.deepEqual(kinds(a), ['outside'])
})

test('the hinge frame follows rotated walls and provides a tested alternative swing', () => {
  const a = room('a')
  const diagonal = ({ x, y }) => pt((x - y) * Math.SQRT1_2, (x + y) * Math.SQRT1_2)
  a.points = a.points.map(diagonal)
  a.openings = [opening(0)]
  const { x, y } = diagonal(pt(1.65, 0.83))
  a.items = [piece(x, y, 0.1, 0.1, 45)]
  const [swing] = findings(a)
  assert.equal(swing.kind, 'swing')
  assert.match(swing.detail, /flipping/i)
  assert.deepEqual(swing.selection, { room: 'a', opening: 'o0' })
  a.openings[0].flip = true
  assert.deepEqual(findings(a), [])
})

test('swing intersections include crossing edges and exclude bounding-box corners, tangencies and rugs', () => {
  const a = room('a')
  a.openings = [opening(0)]
  for (const object of [
    piece(2.4, 0.9),
    piece(1.5, 1.05),
    piece(1.4, 0.25, 0.2, 0.3),
    piece(2, 0.5, 1, 1, 0, 'rug'),
  ]) {
    a.items = [object]
    assert.deepEqual(findings(a), [])
  }
  a.items = [piece(2, 0.5, 3, 0.2)]
  assert.deepEqual(kinds(a), ['swing'])
  assert.match(findings(a)[0].detail, /both hinge/i)
  a.openings[0].type = 'passage'
  assert.deepEqual(findings(a), [])
})

test('a swing against the opposite wall distinguishes windows from passages on either side', () => {
  const a = room('a', 0, 0, 4, 0.8)
  const b = room('b', 0, 0.8)
  a.openings = [opening(0)]
  assert.match(findings(a)[0].title, /wall 3/)
  a.openings.push(opening(2, 'window'))
  assert.deepEqual(kinds(a), ['swing'])
  a.openings[1].type = 'passage'
  assert.deepEqual(kinds(a), [])
  a.openings.pop()
  b.openings = [opening(0, 'passage')]
  assert.deepEqual(kinds(a, b), [])
  b.openings[0].width = 0.6
  assert.deepEqual(kinds(a, b), ['swing'])
})

test('a one-sided door and passage connect three rooms regardless of ownership or input order', () => {
  const a = room('a'),
    b = room('b', 4),
    c = room('c', 8)
  a.openings = [opening(3)]
  b.openings = [opening(3), opening(1, 'passage')]
  assert.deepEqual(findings(c, b, a), [])
  b.openings[0].type = 'window'
  const results = findings(c, b, a)
  assert.deepEqual(
    results.map((f) => f.kind),
    ['disconnected'],
  )
  assert.match(results[0].title, /2 rooms/)
  assert.deepEqual(results[0].selection, { room: 'c' })
  c.openings = [opening(0)]
  assert.deepEqual(findings(c, b, a), [])
})

test('review does not infer a ground-level external entry requirement on higher floors', () => {
  const a = room('a'),
    b = room('b', 4)
  a.openings = [opening(1)]
  const results = reviewProject(project([a, b], [room('c')], []))
  assert.deepEqual(
    results.map((f) => [f.kind, f.floorId]),
    [['entry', 'f0']],
  )
  assert.deepEqual(reviewProject(project([])), [])
})

test('a shared partition ending inside an opening reports a junction without duplicate access findings', () => {
  const a = room('a'),
    b = room('b', 4, 0, 4, 2),
    c = room('c', 4, 2, 4, 2)
  a.openings = [opening(0), opening(1)]
  const results = findings(a, b, c)
  assert.deepEqual(
    results.map((f) => f.kind),
    ['junction'],
  )
  assert.deepEqual(results[0].selection, { room: 'a', opening: 'o1' })
  assert.deepEqual(kinds(a, b), ['junction'])
  a.openings[1].type = 'window'
  assert.equal(findings(a, b)[0].kind, 'junction')
  a.openings[1] = opening(1, 'door', 0.375)
  assert.deepEqual(findings(a, b), [])
})

test('collinear vertices on the far side of a shared door do not create a junction', () => {
  const a = room('a'),
    b = room('b', 4)
  b.points.push(pt(4, 2))
  a.openings = [opening(1), opening(3)]
  assert.deepEqual(findings(a, b), [])
})

test('close opposing walls reveal width and skew without creating a spurious entry', () => {
  const a = room('a'),
    b = room('b', 4.03)
  a.openings = [opening(1)]
  const results = findings(a, b)
  assert.deepEqual(
    results.map((f) => f.kind),
    ['gap'],
  )
  assert.deepEqual(results[0].selection, { room: 'a', wall: 1 })
  assert.match(results[0].detail, /30 mm/)
  assert.match(reviewProject(project([a, b]), 'ft')[0].detail, /1.18 in/)
  b.points[3].x = 4
  assert.deepEqual(kinds(a, b), ['skew'])
  assert.match(findings(a, b)[0].detail, /0 mm to 30 mm/)
})

test('short, far, exactly joined or submillimetre wall pairs are ignored', () => {
  const a = room('a')
  a.openings = [opening(3)]
  for (const b of [room('b', 4.02, 3.8), room('b', 4.09), room('b', 4), room('b', 4.0002)]) {
    b.openings = [opening(1)]
    assert.deepEqual(findings(a, b), [])
  }
})

test('checks are stable, unique per neighboring room, nonmutating and ordered after conflicts', () => {
  const a = room('a'),
    b = room('b', 4.03, 0, 4, 2),
    c = room('c', 4.03, 2, 4, 2)
  const d = room('d')
  d.items = [piece(0.1, 0.1, 1, 1)]
  const input = project([a, b, c], [d])
  const copy = structuredClone(input)
  const results = reviewProject(input)
  assert.deepEqual(input, copy)
  assert.deepEqual(reviewProject(input), results)
  assert.equal(results.filter((f) => f.kind === 'gap').length, 2)
  assert.equal(new Set(results.map((f) => f.id)).size, results.length)
  assert.equal(results[0].floorId, 'f1')
  assert.equal(results[0].severity, 'conflict')
  assert.ok(results.slice(1).every((f) => f.severity === 'check'))
})
