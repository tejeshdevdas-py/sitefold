import test from 'node:test'
import assert from 'node:assert/strict'
import { area, rect, pt, signed } from '../src/geometry.js'
import {
  inMetres,
  makeSnapper,
  metresPerPixel,
  nextName,
  paperMap,
  rectangle,
  resamplePaper,
  roomError,
  scaleError,
  snapPoint,
} from '../src/photoGeometry.js'

const photo = { w: 1280, h: 840 }
const line = [pt(140, 775), pt(1140, 775)]
const living = { name: 'Living', points: rect(140, 110, 600, 600) }
const almost = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' expected near ' + b)

test('a measured diagonal calibrates in metres or feet', () => {
  const diagonal = [pt(0, 0), pt(300, 400)]
  almost(metresPerPixel(diagonal, '5', 'm'), 0.01)
  almost(metresPerPixel(diagonal, '10', 'ft'), 3.048 / 500)
  assert.equal(metresPerPixel([pt(1, 1)], 3, 'm'), 0)
})

test('incomplete or extreme scales fail before a project can contain impossible image bounds', () => {
  for (const distance of ['0', '-1', 'Infinity', '0.000001', '5e9']) {
    assert.ok(scaleError(photo, line, distance, 'm', []))
  }
  assert.ok(scaleError(photo, [pt(0, 0), pt(0, 1)], 3, 'm', []))
  assert.equal(scaleError(photo, line, 10, 'm', []), '')
})

test('recalibrating checks saved rooms against floor span and edge limits', () => {
  assert.match(scaleError(photo, line, 400, 'm', [living]), /200 m/)
  assert.match(scaleError(photo, line, 0.05, 'm', [living]), /too small/)
  assert.equal(scaleError(photo, line, 8, 'm', [living]), '')
})

test('two opposite taps work for all rectangle directions', () => {
  for (const [a, b] of [
    [0, 2],
    [1, 3],
    [2, 0],
    [3, 1],
  ]) {
    assert.deepEqual(rectangle(living.points[a], living.points[b]), living.points)
  }
})

test('counterclockwise clicks export clockwise, preserving real world area and input', () => {
  const reversed = [...living.points].reverse()
  const points = inMetres(reversed, 0.01)
  almost(area(points), 36)
  assert.ok(signed(points) > 0)
  assert.ok(signed(reversed) < 0)
})

test('existing shared corners have priority over new axis snaps', () => {
  const snapped = snapPoint(pt(741, 112), [pt(742, 700)], [living], 10)
  assert.deepEqual(snapped, pt(740, 110))
})

test('mid-edge snaps meet the wall exactly and can line up with a draft corner', () => {
  const start = snapPoint(pt(743, 408), [pt(850, 410)], [living], 10)
  assert.deepEqual(start, pt(740, 410))
  assert.equal(roomError(rect(740, 410, 400, 300), 0.01, [living], 'm'), '')
})

test('diagonal T junction lands on the existing edge', () => {
  const room = { points: [pt(0, 0), pt(100, 100), pt(0, 100)] }
  const q = snapPoint(pt(50, 56), [], [room], 5)
  almost(q.x, 53)
  almost(q.y, 53)
})

test('axis assist leaves intentional angles alone', () => {
  assert.deepEqual(snapPoint(pt(136, 713), [pt(140, 110), pt(740, 710)], [], 10), pt(140, 710))
  assert.deepEqual(snapPoint(pt(160, 733), [pt(140, 110), pt(740, 710)], [], 10), pt(160, 733))
})

test('bounding-box snap filtering is equivalent to checking every visible and distant wall', () => {
  const rooms = Array.from({ length: 60 }, (_, i) => ({
    points: rect((i % 10) * 90, Math.floor(i / 10) * 86, 85, 80),
  }))
  const quick = makeSnapper(rooms)
  for (let n = 0; n < 180; n++) {
    const p = pt(((n * 67) % 920) - 10, ((n * 73) % 530) - 12)
    const draft = [pt(200, 200)]
    const radius = 3 + (n % 15)
    assert.deepEqual(quick(p, draft, radius), snapPoint(p, draft, rooms, radius))
  }
})

test('edge sharing is accepted, overlaps and complete containment identify the conflicting room', () => {
  assert.equal(roomError(rect(740, 110, 400, 600), 0.01, [living], 'm'), '')
  assert.match(roomError(rect(739, 110, 400, 600), 0.01, [living], 'm'), /Living/)
  assert.match(roomError(rect(200, 200, 40, 40), 0.01, [living], 'm'), /Living/)
  assert.match(roomError(living.points, 0.01, [living], 'm'), /Living/)
})

test('tiny rooms, self-crossings, excessive span and room count are rejected', () => {
  assert.match(roomError([], 0.01, [], 'm'), /three/)
  assert.match(roomError(rect(0, 0, 9, 500), 0.01, [], 'ft'), /ft/)
  assert.match(roomError([pt(0, 0), pt(100, 95), pt(0, 90), pt(95, 0)], 0.01, [], 'm'), /crossing/)
  assert.match(roomError(rect(0, 0, 201, 200), 1, [], 'm'), /200 m/)
  assert.match(roomError(rect(0, 0, 2, 2), 1, Array(500).fill(living), 'm'), /500/)
})

test('automatic names skip occupied slots after edits and deletions', () => {
  assert.equal(nextName([]), 'Room 1')
  assert.equal(nextName([{ name: 'Room 3' }, { name: 'ROOM 4' }]), 'Room 5')
})

test('skewed paper maps all four corners to their source pixels', () => {
  const corners = [pt(13, 9), pt(560, 25), pt(421, 480), pt(42, 445)]
  const [a, b, c, d, e, f, g, h] = paperMap(corners)
  for (const [i, { x, y }] of rect(0, 0, 1, 1).entries()) {
    almost((a * x + b * y + c) / (g * x + h * y + 1), corners[i].x)
    almost((d * x + e * y + f) / (g * x + h * y + 1), corners[i].y)
  }
})

test('crossed, collapsed, nonfinite or reversed paper corners are rejected', () => {
  const p = rect(0, 0, 500, 700)
  for (const bad of [
    [p[0], p[2], p[1], p[3]],
    rect(0, 0, 1, 1),
    [pt(NaN, 0), ...p.slice(1)],
    p.reverse(),
  ]) {
    assert.equal(paperMap(bad), null)
  }
})

test('paper correction keeps every pixel when no resampling is needed', () => {
  const width = 24,
    height = 13
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : (i * 37) % 256,
  )
  const output = { width, height, data: new Uint8ClampedArray(data.length) }
  resamplePaper({ width, height, data }, output, paperMap(rect(0, 0, width, height)))
  assert.deepEqual(output.data, data)
})

test('downsampling interpolates all four surrounding pixels without dark borders', () => {
  const data = new Uint8ClampedArray([
    0, 8, 16, 255, 40, 48, 56, 255, 100, 108, 116, 255, 140, 148, 156, 255,
  ])
  const output = { width: 1, height: 1, data: new Uint8ClampedArray(4) }
  resamplePaper({ width: 2, height: 2, data }, output, [2, 0, 0, 0, 2, 0, 0, 0])
  assert.deepEqual([...output.data], [70, 78, 86, 255])
})
