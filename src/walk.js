import { area, bounds, clockwise, dist, projectOn, validPoly } from './geometry.js'

const eps = 1e-7
const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
const touches = (a, b, c) => projectOn(c, a, b).distance < eps
const crosses = (a, b, c, d) =>
  (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) ||
  touches(a, b, c) ||
  touches(a, b, d) ||
  touches(c, d, a) ||
  touches(c, d, b)
const clean = (n) => Math.round(n * 1e10) / 1e10

// Headings use screen coordinates, clockwise from the positive horizontal axis.
export function nextWall(path, length, degrees) {
  if (!Number.isFinite(length) || length < 0.1 - 1e-10)
    return { error: 'The minimum wall length is 10 cm.' }
  if (!Number.isFinite(degrees) || degrees < 0 || degrees > 360)
    return { error: 'Enter an angle from 0° to 360°.' }
  const a = path.at(-1),
    angle = (degrees * Math.PI) / 180
  const b = { x: clean(a.x + length * Math.cos(angle)), y: clean(a.y + length * Math.sin(angle)) }
  if (dist(b, path[0]) < eps) {
    const result = closeWalk(path)
    return result.error ? result : { path, closed: true }
  }
  if (path.length >= 200) return { error: 'Close this outline before adding more than 200 walls.' }
  const proposed = [...path, b]
  const box = bounds(proposed)
  if (box.w > 200 || box.d > 200) return { error: 'Keep both room dimensions within 200 m.' }
  const previous = path.at(-2)
  if (previous && (touches(previous, a, b) || touches(a, b, previous))) {
    return { error: 'This would double back along the previous wall.' }
  }
  for (let i = 1; i < path.length - 1; i++) {
    if (crosses(a, b, path[i - 1], path[i]))
      return { error: 'The new wall would cross or touch an earlier wall.' }
  }
  return { path: proposed, closed: false }
}

export function closeWalk(path) {
  if (path.length < 3) return { error: 'Enter at least two walls before closing.' }
  if (dist(path[0], path.at(-1)) < 0.1 - 1e-10)
    return { error: 'The remaining gap is under 10 cm. Check the last measurement.' }
  if (area(path) < 0.04) return { error: 'Change direction to enclose at least 0.04 m².' }
  if (!validPoly(path)) return { error: 'The closing wall would cross or overlap another wall.' }
  const { x, y, w, d } = bounds(path)
  if (w > 200 || d > 200) return { error: 'Keep both room dimensions within 200 m.' }
  return { points: clockwise(path.map((p) => ({ x: clean(p.x - x), y: clean(p.y - y) }))) }
}
