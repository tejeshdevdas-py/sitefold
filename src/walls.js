import { commonLength, dist, mix, openingLine, pt, step, projectOn } from './geometry.js'
import { adjustLabel, roomError, snapPoint } from './operations.js'

const EPS = 1e-7
const dot = (p, q) => p.x * q.x + p.y * q.y
const delta = (a, b) => pt(a.x - b.x, a.y - b.y)
const translate = (a, v, t) => pt(a.x + v.x * t, a.y + v.y * t)

// All outlines wind clockwise in screen coordinates. A positive offset grows
// the selected room. Opposite-facing neighbours use the same world direction.
export function wallGroup(rooms, id, index) {
  const room = rooms.find((r) => r.id === id)
  if (!room?.points[index]) return null
  const a = room.points[index],
    b = room.points[(index + 1) % room.points.length]
  const length = dist(a, b)
  const tangent = pt((b.x - a.x) / length, (b.y - a.y) / length)
  const normal = pt(tangent.y, -tangent.x)
  const targets = []
  const candidates = []
  for (const r of rooms) {
    r.points.forEach((start, edge) => {
      const end = r.points[(edge + 1) % r.points.length]
      const u = delta(start, a),
        v = delta(end, a)
      const offset = dot(u, normal)
      if (Math.abs(offset - dot(v, normal)) > EPS) return
      const s = dot(u, tangent),
        t = dot(v, tangent)
      const entry = { r, edge, lo: Math.min(s, t), hi: Math.max(s, t), offset }
      if (Math.abs(offset) < EPS) candidates.push(entry)
      else targets.push(entry)
    })
  }
  // Follow actual overlaps, including T junctions. A corner alone does not
  // link two rooms. Extra collinear vertices in one outline follow their run.
  const linked = new Map([[room, new Set([index])]])
  const queue = [{ r: room, lo: 0, hi: length }]
  let lo = 0,
    hi = length
  for (const current of queue) {
    for (const edge of candidates) {
      if (linked.get(edge.r)?.has(edge.edge)) continue
      const overlap = Math.min(current.hi, edge.hi) - Math.max(current.lo, edge.lo)
      if (overlap <= EPS && !(edge.r === current.r && overlap >= -EPS)) continue
      if (!linked.has(edge.r)) linked.set(edge.r, new Set())
      linked.get(edge.r).add(edge.edge)
      lo = Math.min(lo, edge.lo)
      hi = Math.max(hi, edge.hi)
      queue.push(edge)
    }
  }
  // A T junction can land in a doorway on a longer wall belonging to a third
  // room. Cache the stationary cuts once, not on every pointer movement.
  const cuts = []
  for (const r of rooms) {
    for (const opening of r.openings) {
      if (!linked.get(r)?.has(opening.edge)) cuts.push(openingLine(r, opening))
    }
  }
  return { rooms, room, index, linked, targets, cuts, normal, tangent, a, b, length, lo, hi }
}

export function wallLine(group, offset, target) {
  const origin = translate(group.a, group.normal, offset)
  return [
    translate(origin, group.tangent, Math.min(group.lo, target?.lo ?? group.lo)),
    translate(origin, group.tangent, Math.max(group.hi, target?.hi ?? group.hi)),
  ]
}

// Pixel tolerance is converted to metres by the viewport. The grid fallback
// is relative to the original wall, so a zero drag never nudges a traced plan.
export function wallOffset(group, motion, tolerance = 0) {
  const raw = dot(motion, group.normal)
  if (!tolerance) return { offset: raw }
  let best = Math.min(tolerance, Math.abs(raw)),
    target
  for (const candidate of group.targets) {
    const gap = Math.abs(raw - candidate.offset)
    if (gap < best) {
      best = gap
      target = candidate
    }
  }
  return target
    ? { offset: target.offset, guide: wallLine(group, target.offset, target) }
    : { offset: step(raw) }
}

// Shift the support line. Intersect it with each adjoining wall rather than
// shearing sloped corners, then retain absolute positions along the wall for
// doors and windows. Never squeeze an opening to make an invalid edit fit.
function shifted(room, edges, normal, offset) {
  const p = room.points,
    n = p.length
  const points = p.map((a, i) => {
    const prev = (i + n - 1) % n
    const before = edges.has(prev),
      after = edges.has(i)
    if (!before && !after) return a
    if (before && after) return translate(a, normal, offset)
    const v = delta(a, p[before ? (i + 1) % n : prev])
    return translate(a, v, offset / dot(v, normal))
  })
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    if (
      Math.max(Math.abs(points[i].x), Math.abs(points[i].y)) > 10000 ||
      !(dot(delta(points[j], points[i]), delta(p[j], p[i])) > 0)
    )
      return null
  }
  const openings = room.openings.map((o) => {
    const i = o.edge,
      j = (i + 1) % n
    if (points[i] === p[i] && points[j] === p[j]) return o
    const center = mix(p[i], p[j], o.t)
    const direction = delta(points[j], points[i])
    const t = dot(delta(center, points[i]), direction) / dot(direction, direction)
    return { ...o, t }
  })
  return adjustLabel({ ...room, points, openings })
}

export function moveWall(group, offset) {
  const { rooms, normal, linked } = group
  if (!Number.isFinite(offset)) return { rooms, error: 'Enter a valid wall offset.' }
  if (Math.abs(offset) < EPS) return { rooms, error: '' }
  const next = rooms.map((r) => (linked.has(r) ? shifted(r, linked.get(r), normal, offset) : r))
  if (next.includes(null))
    return { rooms, error: 'This move would collapse a wall or exceed the plan limits.' }
  // Validate the final state as one unit. Checking against the old positions
  // would incorrectly reject every expansion across a shared wall.
  for (let i = 0; i < rooms.length; i++) {
    if (next[i] === rooms[i]) continue
    const error = roomError(next[i], next)
    if (error) return { rooms, error: next[i].name + ' · ' + error }
    const points = rooms[i].points
    const moved = linked.get(rooms[i])
    for (let j = 0; j < points.length; j++) {
      if (moved.has(j) === moved.has((j + points.length - 1) % points.length)) continue
      const path = [points[j], next[i].points[j]]
      if (group.cuts.some((cut) => commonLength(path, cut) > EPS))
        return { rooms, error: 'This wall would cross an opening. Move the opening first.' }
    }
  }
  return { rooms: next, error: '' }
}

// A projected edge is a stronger constraint than grid rounding. Honour corner
// and axis alignment when they also lie on the candidate segment.
export function snapToWall(p, rooms, draft, limit, editing) {
  const grid = snapPoint(p, draft.length ? [...rooms, { points: draft }] : rooms, limit)
  let best = limit,
    hit
  for (const r of rooms) {
    const n = r.points.length
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      if (editing?.r === r && (i === editing.vertex || j === editing.vertex)) continue
      const a = r.points[i],
        b = r.points[j]
      const q = projectOn(p, a, b)
      if (q.distance >= best) continue
      best = q.distance
      const projected = projectOn(grid, a, b)
      const target = dist(projected, p) <= limit ? projected : q
      hit = { point: pt(target.x, target.y), guide: [a, b] }
    }
  }
  return hit ?? { point: grid }
}
