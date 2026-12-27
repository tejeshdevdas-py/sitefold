import test from 'node:test'
import assert from 'node:assert/strict'
import { closeWalk, nextWall } from '../src/walk.js'
import { area, bounds, dist, factor, pt, signed, validPoly } from '../src/geometry.js'

function trace(...steps) {
  let path = [pt(0, 0)]
  for (const [length, heading] of steps) {
    const result = nextWall(path, length, heading)
    assert.ok(result.path, result.error)
    path = result.path
  }
  return path
}

test('three measurements close a 4 m by 3 m rectangle with or without the explicit final segment', () => {
  const path = trace([4, 0], [3, 90], [4, 180])
  const result = nextWall(path, 3, 270)
  assert.ok(result.closed)
  assert.equal(result.path.length, 4)
  assert.equal(signed(closeWalk(path).points), 12)
})
test('counterclockwise and negative positions are normalized without stretching the room', () => {
  const path = trace([4, 180], [3, 90], [4, 0])
  const { points } = closeWalk(path)
  assert.equal(signed(points), 12)
  assert.equal(bounds(points).x, 0)
})
test('custom angles preserve the requested length and concave corners are allowed', () => {
  const triangle = trace([3, 0], [2, 135])
  assert.ok(Math.abs(dist(...triangle.slice(1)) - 2) < 1e-8)
  assert.ok(validPoly(closeWalk(triangle).points))
  const path = trace([4, 0], [2, 90], [2, 180], [2, 90], [2, 180])
  assert.equal(area(closeWalk(path).points), 12)
})
test('rejects crossings, retraces and closing lines through existing edges', () => {
  const a = trace([4, 0], [3, 90], [2, 180])
  assert.match(nextWall(a, 4, 270).error, /cross/)
  assert.match(nextWall(a, 2, 0).error, /double back/)
  const b = trace([4, 0], [2, 90], [2, 180], [2, 90], [4, 0])
  assert.ok(closeWalk(b).error)
  assert.ok(nextWall(a, 2, 270).path)
})
test('enforces finite lengths, minimum size, extent and angle range', () => {
  const start = [pt(0, 0)]
  for (const len of [0, 0.099, NaN, Infinity, 201]) assert.ok(nextWall(start, len, 0).error)
  for (const angle of [-1, 361, NaN]) assert.ok(nextWall(start, 1, angle).error)
  assert.ok(nextWall(start, 0.1, 360).path)
  assert.ok(nextWall(start, 200, 0).path)
  assert.ok(closeWalk(trace([0.1, 0], [0.1, 90])).error)
})
test('decimal feet convert to metres once', () => {
  const f = factor('ft')
  const polygon = closeWalk(trace([12 / f, 0], [10 / f, 90], [12 / f, 180])).points
  assert.ok(Math.abs(area(polygon) * f * f - 120) < 1e-8)
})
