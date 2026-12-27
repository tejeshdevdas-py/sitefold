// Model coordinates are metres; y increases downwards, as in SVG.
const EPS = 1e-7
export const uid = () =>
  globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)
export const clamp = (v, min, max) => Math.max(min, Math.min(v, max))
export const pt = (x, y) => ({ x, y })
export const dist2 = (p, q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2
export const dist = (p, q) => Math.sqrt(dist2(p, q))
export const step = (x, s = 0.05) => Math.round(x / s) * s
export const mix = (a, b, t) => pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
export const edges = (p) => p.map((a, i) => [a, p[(i + 1) % p.length]])
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
export function signed(p) {
  let twice = 0
  for (let i = 1; i < p.length - 1; i++) twice += cross(p[0], p[i], p[i + 1])
  return twice / 2
}
export const area = (p) => Math.abs(signed(p))
export const clockwise = (p) => (signed(p) < 0 ? [...p].reverse() : p)
export function perimeter(p) {
  let sum = 0
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) sum += dist(p[j], p[i])
  return sum
}
export function bounds(points) {
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity
  for (const p of points) {
    x = Math.min(p.x, x)
    y = Math.min(y, p.y)
    r = Math.max(p.x, r)
    b = Math.max(p.y, b)
  }
  return points.length ? { x, y, r, b, w: r - x, d: b - y } : { x: 0, y: 0, r: 8, b: 6, w: 8, d: 6 }
}
export const rect = (x, y, w, d) => [pt(x, y), pt(x + w, y), pt(x + w, y + d), pt(x, y + d)]
export function projectOn(c, a, b) {
  const t = clamp(((b.x - a.x) * (c.x - a.x) + (b.y - a.y) * (c.y - a.y)) / (dist2(a, b) || 1), 0, 1)
  const p = mix(a, b, t)
  return { ...p, t, distance: dist(p, c) }
}
// Compare signed distances separately. A long segment must not amplify
// round-off at a corner shared by two independently rotated outlines.
function straddles(a, b, c, d) {
  const x = cross(a, b, c),
    y = cross(a, b, d)
  if (x >= 0 === y >= 0) return false
  const limit = EPS * dist(a, b)
  return Math.abs(x) > limit && Math.abs(y) > limit
}
function intersects(a, b, c, d, strict = false) {
  if (straddles(a, b, c, d) && straddles(c, d, a, b)) return true
  return (
    !strict &&
    [projectOn(c, a, b), projectOn(d, a, b), projectOn(a, c, d), projectOn(b, c, d)].some(
      (p) => p.distance < EPS,
    )
  )
}
export function validPoly(p) {
  if (
    !Array.isArray(p) ||
    p.length < 3 ||
    p.length > 200 ||
    p.some((q) => !Number.isFinite(q?.x) || !Number.isFinite(q?.y))
  )
    return false
  if (area(p) < 0.04) return false
  const lines = edges(p)
  for (const [i, [a, b]] of lines.entries()) {
    if (dist(a, b) < 0.0999999) return false
    const c = p[(i + 2) % p.length]
    if (projectOn(c, a, b).distance < EPS || projectOn(a, b, c).distance < EPS) return false
    for (let j = i + 2; j < p.length; j++) {
      if (i === 0 && j === p.length - 1) continue
      if (intersects(a, b, ...lines[j])) return false
    }
  }
  return true
}
function xsAt(lines, y) {
  return lines
    .filter(([a, b]) => a.y > y !== b.y > y)
    .map(([a, b]) => a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
    .sort((a, b) => a - b)
}
export function inside(p, points) {
  let hit = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j]
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y)) hit = !hit
  }
  return hit
}
export function overlaps(p, q) {
  const a = bounds(p),
    b = bounds(q)
  if (a.x >= b.r - EPS || b.x >= a.r - EPS || a.y >= b.b - EPS || b.y >= a.b - EPS) return false
  const u = edges(p),
    v = edges(q)
  if (u.some(([a, b]) => v.some(([c, d]) => intersects(a, b, c, d, true)))) return true
  // With no proper crossings, a scan through each strip also catches coincident
  // edges with interiors on the same side, as well as complete containment.
  const ys = [...p, ...q].map((a) => a.y).sort((a, b) => a - b)
  for (let i = 1; i < ys.length; i++) {
    if (ys[i] - ys[i - 1] < EPS) continue
    const y = (ys[i - 1] + ys[i]) / 2,
      x = xsAt(u, y),
      z = xsAt(v, y)
    for (let j = 0; j < x.length; j += 2)
      for (let k = 0; k < z.length; k += 2)
        if (Math.min(x[j + 1], z[k + 1]) - Math.max(x[j], z[k]) > EPS) return true
  }
  return false
}
export function center(points) {
  const { x, y, w, d } = bounds(points),
    mid = pt(x + w / 2, y + d / 2)
  if (inside(mid, points)) return mid
  let best = mid,
    max = -1
  const sides = edges(points)
  for (let i = 1; i < 16; i++)
    for (let j = 1; j < 16; j++) {
      const p = pt(x + (w * i) / 16, y + (d * j) / 16)
      if (!inside(p, points)) continue
      const gap = Math.min(...sides.map(([a, b]) => projectOn(p, a, b).distance))
      if (gap > max) {
        best = p
        max = gap
      }
    }
  return best
}
export function openingLine(room, o) {
  const a = room.points[o.edge],
    b = room.points[(o.edge + 1) % room.points.length]
  const dt = o.width / 2 / dist(a, b)
  return [mix(a, b, o.t - dt), mix(a, b, o.t + dt)]
}
export function commonLength([a, b], [c, d]) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const len = dist(a, b)
  if (!len || Math.abs(cross(a, b, c)) > EPS * len || Math.abs(cross(a, b, d)) > EPS * len) return 0
  const s = clamp((c.x - a.x) * dx + (c.y - a.y) * dy, 0, len * len)
  const t = clamp((d.x - a.x) * dx + (d.y - a.y) * dy, 0, len * len)
  return Math.abs(s - t) / len
}
export function wallArea(room, floor) {
  let gross = perimeter(room.points) * room.height
  const walls = edges(room.points)
  const box = bounds(room.points)
  for (const r of floor.rooms) {
    if (!r.openings.length) continue
    // Opening segments are contained by their source room's bounds.
    const b = bounds(r.points)
    if (box.x > b.r + EPS || box.y > b.b + EPS || b.x > box.r + EPS || b.y > box.b + EPS) continue
    for (const o of r.openings) {
      const line = openingLine(r, o)
      let length = 0
      for (const wall of walls) length += commonLength(wall, line)
      gross -= length * Math.min(room.height, o.type === 'window' ? 1.2 : 2.1)
    }
  }
  return Math.max(0, gross)
}
export function fitsOpening(room, o, rooms) {
  const wall = edges(room.points)[o.edge]
  if (!wall || o.width < 0.15 || Math.min(o.t, 1 - o.t) * dist(...wall) < o.width / 2 - EPS)
    return false
  const line = openingLine(room, o)
  return rooms.every((r) =>
    r.openings.every((a) => a.id === o.id || commonLength(line, openingLine(r, a)) < EPS),
  )
}
export function move(room, dx, dy) {
  const shift = (p) => ({ ...p, x: p.x + dx, y: p.y + dy })
  return {
    ...room,
    points: room.points.map(shift),
    items: room.items.map(shift),
    notes: room.notes.map(shift),
    ...(room.label ? { label: shift(room.label) } : {}),
  }
}
// Candidate pins prefer open corners, leaving the room name and other pins legible.
export function freePin(r) {
  const b = bounds(r.points),
    label = r.label || center(r.points)
  let best = center(r.points),
    score = -Infinity
  const walls = edges(r.points)
  for (let i = 1; i < 12; i++)
    for (let j = 1; j < 12; j++) {
      const p = pt(b.x + (b.w * i) / 12, b.y + (b.d * j) / 12)
      if (!inside(p, r.points)) continue
      const gap = Math.min(...walls.map(([a, b]) => projectOn(p, a, b).distance))
      let value = Math.min(0.48, gap) * 2 - Math.abs(gap - 0.48) * 0.3
      value -= Math.max(0, 1.14 - dist(label, p)) * 3
      for (const n of r.notes) value -= Math.max(0, 0.82 - dist(n, p)) * 6
      for (const a of r.items)
        if (a.type !== 'rug') value -= Math.max(0, Math.hypot(a.w, a.d) / 2 + 0.24 - dist(a, p))
      if (value > score) {
        best = p
        score = value
      }
    }
  return best
}
export const factor = (unit) => (unit === 'ft' ? 1 / 0.3048 : 1)
export const lengthText = (m, u) => (m * factor(u)).toFixed(2) + ' ' + u
export const areaText = (n, u) => (n * factor(u) ** 2).toFixed(1) + ' ' + u + '²'
