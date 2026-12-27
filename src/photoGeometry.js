import { area, bounds, clamp, clockwise, dist, factor, overlaps, rect, validPoly } from './geometry.js'

// A point stays in pixels until the user supplies a real length.
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

export function metresPerPixel(line, length, units) {
  if (line.length !== 2 || dist(...line) < 4) return 0
  const metres = Number(length) / factor(units)
  return Number.isFinite(metres) && metres > 0 ? metres / dist(...line) : 0
}

export function inMetres(points, scale) {
  return clockwise(points.map(({ x, y }) => ({ x: x * scale, y: y * scale })))
}

export function rectangle(a, b) {
  const { x, y, w, d } = bounds([a, b])
  return rect(x, y, w, d)
}

export function nextName(rooms) {
  const taken = new Set(rooms.map((r) => r.name.toLowerCase()))
  let i = rooms.length + 1
  while (taken.has('room ' + i)) i++
  return 'Room ' + i
}

export function scaleError(image, line, length, units, rooms) {
  if (line.length === 2 && dist(...line) < 4)
    return 'These points are too close. Use a longer reference.'
  const s = metresPerPixel(line, length, units)
  if (line.length !== 2 || length === '') return ''
  if (!s || Math.max(image.w, image.h) * s > 10000 || Math.min(image.w, image.h) * s < 0.01)
    return 'Enter a positive distance that fits a floor plan.'
  if (rooms.length) {
    const box = bounds(rooms.flatMap((room) => room.points))
    if (Math.max(box.w, box.d) * s > 200) return 'The traced floor exceeds 200 m. Check your scale.'
    if (rooms.some((r) => !validPoly(inMetres(r.points, s))))
      return 'This scale makes a traced room too small. Check the distance.'
  }
  return ''
}

export function roomError(points, scale, rooms, units) {
  if (rooms.length >= 500) return 'A floor can contain up to 500 rooms.'
  if (points.length < 3) return 'Place at least three corners to close this room.'
  const metres = inMetres(points, scale)
  if (area(metres) < 0.04 || !validPoly(metres)) {
    return (
      'Check for crossing walls and keep each side at least ' + (units === 'ft' ? '0.33 ft.' : '10 cm.')
    )
  }
  const box = bounds([...rooms.flatMap((room) => room.points), ...points])
  if (Math.max(box.w, box.d) * scale > 200) return 'The traced floor exceeds 200 m. Check your scale.'
  const other = rooms.find((room) => overlaps(metres, inMetres(room.points, scale)))
  return other ? 'This room overlaps ' + other.name + '. Drag a corner to adjust it.' : ''
}

function project(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
  return { x: a.x + dx * t, y: a.y + dy * t }
}

// Precompute room extents once per completed trace. Most pointer moves
// can skip every wall outside the current snap radius.
export function makeSnapper(rooms) {
  const index = rooms.map((room) => ({ room, box: bounds(room.points) }))
  return (point, draft, radius) => {
    const near = []
    for (const { room, box } of index) {
      if (
        point.x + radius >= box.x &&
        point.x - radius <= box.r &&
        point.y + radius >= box.y &&
        point.y - radius <= box.b
      )
        near.push(room)
    }
    return snapPoint(point, draft, near, radius)
  }
}

// Prefer exact corners first. Project to an existing edge for a T junction,
// otherwise line up with the current room's nearest vertical and horizontal.
export function snapPoint(p, draft, rooms, radius) {
  let best = radius,
    corner = null,
    edge = null
  let x = p.x,
    y = p.y
  let nearX = radius * 0.55,
    nearY = nearX
  for (const q of draft) {
    const dx = Math.abs(q.x - p.x),
      dy = Math.abs(q.y - p.y)
    if (dx < nearX) {
      x = q.x
      nearX = dx
    }
    if (dy < nearY) {
      y = q.y
      nearY = dy
    }
  }
  for (const { points } of rooms) {
    for (const q of points) {
      const d = dist(p, q)
      if (d < best) {
        best = d
        corner = q
      }
    }
  }
  if (corner) return corner
  for (const { points } of rooms) {
    for (let i = 0; i < points.length; i++) {
      const q = project(p, points[i], points[(i + 1) % points.length])
      const d = dist(p, q)
      if (d < best) {
        const aligned = project({ x, y }, points[i], points[(i + 1) % points.length])
        best = d
        edge = dist(p, aligned) <= radius ? aligned : q
      }
    }
  }
  return edge || { x, y }
}

// Inverse perspective map from the unit square into a clockwise image quad.
// The user supplies the target aspect ratio, which a single arbitrary photo
// cannot determine without knowing more about the camera or the paper.
export function paperMap(points) {
  if (
    points.length !== 4 ||
    points.some(
      (p, i) =>
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        cross(p, points[(i + 1) % 4], points[(i + 2) % 4]) < 64,
    )
  )
    return null
  const [a, b, c, d] = points
  const bx = b.x - c.x,
    by = b.y - c.y
  const dx = d.x - c.x,
    dy = d.y - c.y
  const sx = a.x - b.x + c.x - d.x,
    sy = a.y - b.y + c.y - d.y
  const det = bx * dy - dx * by
  const u = (sx * dy - dx * sy) / det
  const v = (bx * sy - sx * by) / det
  return [
    b.x - a.x + u * b.x,
    d.x - a.x + v * d.x,
    a.x,
    b.y - a.y + u * b.y,
    d.y - a.y + v * d.y,
    a.y,
    u,
    v,
  ]
}

export function resamplePaper(input, output, matrix) {
  const [a, b, c, d, e, f, g, h] = matrix
  const { width: w, height: k, data } = input
  const { width, height, data: pixels } = output
  let i = 0
  for (let row = 0; row < height; row++) {
    const y = (row + 0.5) / height
    for (let col = 0; col < width; col++) {
      const x = (col + 0.5) / width
      const t = 1 / (g * x + h * y + 1)
      const px = clamp((a * x + b * y + c) * t - 0.5, 0, w - 1)
      const py = clamp((d * x + e * y + f) * t - 0.5, 0, k - 1)
      const x0 = Math.floor(px),
        y0 = Math.floor(py)
      const off = (y0 * w + x0) * 4
      const right = x0 < w - 1 ? 4 : 0,
        down = y0 < k - 1 ? w * 4 : 0
      const tx = px - x0,
        ty = py - y0
      for (let channel = 0; channel < 3; channel++) {
        const j = off + channel
        pixels[i++] =
          (1 - ty) * ((1 - tx) * data[j] + tx * data[j + right]) +
          ty * ((1 - tx) * data[j + down] + tx * data[j + down + right])
      }
      pixels[i++] = 255
    }
  }
}
