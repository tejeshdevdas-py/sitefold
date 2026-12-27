import { bounds as planBounds } from './geometry.js'

// Geometry uses the same metre-based X/Y coordinates as the plan.
const EPS = 0.001

export function bounds(points) {
  const { x, y, w, d } = planBounds(points)
  return { x, y, w, d, cx: x + w / 2, cy: y + d / 2 }
}

// Group collinear edges first. Partition them at every start, end and opening
// so that even a short edge sharing part of a long wall cuts through both rooms.
export function wallSegments(rooms) {
  const lines = []
  for (const room of rooms) {
    room.points.forEach((a, i) => {
      const b = room.points[(i + 1) % room.points.length]
      const length = Math.hypot(b.x - a.x, b.y - a.y)
      if (length < EPS) return
      let line = lines.find(
        ({ distance }) => Math.abs(distance(a)) < EPS && Math.abs(distance(b)) < EPS,
      )
      if (!line) {
        const dx = (b.x - a.x) / length
        const dy = (b.y - a.y) / length
        line = {
          edges: [],
          cuts: [],
          distance: (p) => (p.x - a.x) * dy - (p.y - a.y) * dx,
          project: (p) => (p.x - a.x) * dx + (p.y - a.y) * dy,
          at: (s) => ({ x: a.x + s * dx, y: a.y + s * dy }),
        }
        lines.push(line)
      }
      const from = line.project(a)
      const to = line.project(b)
      const lo = Math.min(from, to)
      const hi = Math.max(from, to)
      line.edges.push({ lo, hi, height: room.height || 2.6 })
      for (const opening of room.openings || []) {
        if (opening.edge !== i) continue
        const center = from + (to - from) * opening.t
        const start = Math.max(lo, center - opening.width / 2)
        const end = Math.min(hi, center + opening.width / 2)
        if (end > start) line.cuts.push({ lo: start, hi: end, type: opening.type })
      }
    })
  }
  const walls = []
  for (const line of lines) {
    const marks = [...line.edges, ...line.cuts].flatMap((e) => [e.lo, e.hi]).sort((a, b) => a - b)
    let last = null
    for (let i = 1; i < marks.length; i++) {
      const lo = marks[i - 1]
      const hi = marks[i]
      if (hi - lo < EPS) continue
      const mid = (lo + hi) / 2
      const covers = (e) => mid >= e.lo && mid <= e.hi
      const edges = line.edges.filter(covers)
      if (!edges.length) {
        last = null
        continue
      }
      const height = Math.max(...edges.map((e) => e.height))
      const cuts = line.cuts.filter(covers)
      const type = cuts.find((c) => c.type !== 'window')?.type || cuts[0]?.type || 'wall'
      if (last?.height === height && last.type === type) {
        last.b = line.at(hi)
      } else {
        last = { a: line.at(lo), b: line.at(hi), type, height }
        walls.push(last)
      }
    }
  }
  return walls
}

export function inside(p, room) {
  const points = room.points
  let contained = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j]
    const b = points[i]
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y)) {
      contained = !contained
    }
  }
  return contained
}

function distance(p, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

function itemClearance(p, item) {
  const a = (-(item.angle || 0) * Math.PI) / 180
  const dx = p.x - item.x
  const dy = p.y - item.y
  const u = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) - item.w / 2
  const v = Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) - item.d / 2
  return Math.max(u, v)
}

export function navigable(p, rooms, walls) {
  const room = rooms.find((r) => inside(p, r))
  if (!room) return false
  // Keep the eye out of tall solid furniture, even when rotated off the grid.
  if (
    room.items?.some(
      (item) => (item.type === 'wardrobe' || item.type === 'fridge') && itemClearance(p, item) < 0.1,
    )
  )
    return false
  return walls.every(({ a, b, type }) => {
    if (type === 'door' || type === 'passage') return true
    if (
      p.x < Math.min(a.x, b.x) - 0.18 ||
      p.x > Math.max(a.x, b.x) + 0.18 ||
      p.y < Math.min(a.y, b.y) - 0.18 ||
      p.y > Math.max(a.y, b.y) + 0.18
    )
      return true
    return distance(p, a, b) >= 0.18
  })
}

// A polygon centroid can be outside an L-shaped room or inside a wardrobe.
// Find open space that faces into the room instead.
export function entrance(room) {
  const { x, y, w, d, cx, cy } = bounds(room.points)
  const steps = 18
  let best = -Infinity
  let position = { x: cx, y: cy }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const p = { x: x + (w * (i + 0.5)) / steps, y: y + (d * (j + 0.5)) / steps }
      if (!inside(p, room)) continue
      const clearance = Math.min(
        ...room.points.map((a, k) => distance(p, a, room.points[(k + 1) % room.points.length])),
      )
      let score = Math.min(0.58, clearance) + 0.18 * Math.hypot(i / steps - 0.5, j / steps - 0.5)
      for (const item of room.items || []) {
        if (item.type === 'rug') continue
        score -= Math.max(0, 0.36 - itemClearance(p, item)) * 2
      }
      if (score > best) {
        position = p
        best = score
      }
    }
  }
  return { ...position, yaw: Math.atan2(cx - position.x, position.y - cy) }
}
