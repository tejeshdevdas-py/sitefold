import { area, bounds, center, clamp, dist, edges, mix, openingLine } from './geometry.js'

// Ignore sub-millimetre jitter from dragging and unit conversions.
const epsilon = 0.0005
const same = (a, b) => Math.abs(a - b) < epsilon
const near = (a, b) => dist(a, b) < epsilon
const middle = (line) => mix(line[0], line[1], 0.5)

function summary(floor) {
  const result = { area: 0, rooms: floor.rooms.length, door: 0, window: 0, passage: 0, items: 0 }
  for (const room of floor.rooms) {
    result.area += area(room.points)
    result.items += room.items.length
    for (const opening of room.openings) result[opening.type]++
  }
  return result
}

// IDs, not names or array positions, distinguish duplicates and replacements.
function pair(before, after, details) {
  const original = new Map(before.map((value) => [value.id, value]))
  const result = []
  for (const a of after) {
    const b = original.get(a.id)
    original.delete(a.id)
    const changes = b ? details(b, a) : ['added']
    if (changes.length) result.push({ id: a.id, before: b, after: a, changes })
  }
  for (const b of original.values()) result.push({ id: b.id, before: b, changes: ['removed'] })
  return result
}

function shapeChange(before, after) {
  if (before.length !== after.length) return 'reshaped'
  // Both outlines are clockwise. Start at the same physical corner regardless
  // of vertex indexing, allowing a uniform translation of the entire room.
  const b = bounds(before),
    a = bounds(after)
  const dx = a.x - b.x,
    dy = a.y - b.y
  const start = after.findIndex((p) => same(p.x - before[0].x, dx) && same(p.y - before[0].y, dy))
  if (start === -1) return 'reshaped'
  for (let i = 0; i < before.length; i++) {
    const p = after[(start + i) % after.length]
    if (!same(p.x - before[i].x, dx) || !same(p.y - before[i].y, dy)) return 'reshaped'
  }
  return near(b, a) ? null : 'moved'
}

function furnitureChange(b, a) {
  const changes = []
  if (b.type !== a.type) changes.push('replaced')
  if (!near(b, a)) changes.push('moved')
  if (
    b.type === 'stairs' &&
    a.type === 'stairs' &&
    (b.stairRole !== a.stairRole || !!b.stairUncertain !== !!a.stairUncertain)
  )
    changes.push('stair direction')
  if (!same(b.w, a.w) || !same(b.d, a.d)) changes.push('resized')
  if (!same(Math.sin(((b.angle - a.angle) * Math.PI) / 360), 0)) changes.push('rotated')
  return changes
}

function openingChange(before, after, b, a) {
  const changes = []
  if (b.type !== a.type) changes.push('replaced')
  const from = openingLine(before, b),
    to = openingLine(after, a)
  // A wall resize can change the stored fraction without moving the opening.
  if (!near(middle(from), middle(to))) changes.push('moved')
  if (!same(b.width, a.width)) changes.push('resized')
  const angle = ([p, q]) => Math.atan2(q.y - p.y, q.x - p.x)
  if (!same(Math.sin((angle(from) - angle(to)) / 2), 0)) changes.push('rotated')
  if (b.type === 'door' && a.type === 'door' && !!b.flip !== !!a.flip) changes.push('flipped')
  return changes
}

function dimensionChange(b, a) {
  return (near(b.a, a.a) && near(b.b, a.b)) || (near(b.a, a.b) && near(b.b, a.a)) ? [] : ['changed']
}

export function compareRoom(before, after) {
  const changes = []
  if (!before) changes.push('added')
  else if (!after) changes.push('removed')
  else {
    const shape = shapeChange(before.points, after.points)
    if (shape) changes.push(shape)
    if (before.name !== after.name) changes.push('name')
    if (before.kind !== after.kind) changes.push('kind')
    if (before.finish !== after.finish) changes.push('finish')
    if (!same(before.height, after.height)) changes.push('height')
    if (before.color !== after.color && before.kind === after.kind) changes.push('color')
    if (
      !shape &&
      (before.label || after.label) &&
      !near(before.label || center(before.points), after.label || center(after.points))
    )
      changes.push('label')
  }
  const items = pair(before?.items || [], after?.items || [], furnitureChange)
  const openings = pair(before?.openings || [], after?.openings || [], (b, a) =>
    openingChange(before, after, b, a),
  )
  if (!changes.length && !items.length && !openings.length) return null
  return {
    id: (after || before).id,
    before,
    after,
    changes,
    items,
    openings,
    status: !before ? 'added' : !after ? 'removed' : 'changed',
    beforeArea: before ? area(before.points) : 0,
    afterArea: after ? area(after.points) : 0,
  }
}

export function compareLayouts(before, after) {
  const original = new Map(before.rooms.map((room) => [room.id, room]))
  const rooms = []
  for (const current of after.rooms) {
    const change = compareRoom(original.get(current.id), current)
    original.delete(current.id)
    if (change) rooms.push(change)
  }
  for (const previous of original.values()) rooms.push(compareRoom(previous, null))
  const dimensions = pair(before.dimensions, after.dimensions, dimensionChange)
  return { before: summary(before), after: summary(after), rooms, dimensions }
}

export function compareBounds(before, after) {
  const points = []
  for (const floor of [before, after]) {
    if (!floor) continue
    for (const room of floor.rooms) {
      points.push(...room.points)
      for (const item of room.items) {
        const theta = (item.angle * Math.PI) / 180
        const cos = Math.abs(Math.cos(theta)),
          sin = Math.abs(Math.sin(theta))
        const dx = (cos * item.w + sin * item.d) / 2
        const dy = (sin * item.w + cos * item.d) / 2
        points.push({ x: item.x - dx, y: item.y - dy }, { x: item.x + dx, y: item.y + dy })
      }
    }
    for (const { a, b } of floor.dimensions) points.push(a, b)
  }
  return bounds(points)
}

// Keep only the uncovered sections of the first outline. A moved partition
// should not colour every wall of both adjoining rooms.
export function wallDifference(points, reference) {
  const mask = edges(reference)
  const remaining = []
  for (const [a, b] of edges(points)) {
    const length = dist(a, b)
    if (length < epsilon) continue
    const u = (b.x - a.x) / length,
      v = (b.y - a.y) / length
    const offset = (p) => (p.x - a.x) * v - (p.y - a.y) * u
    const t = (p) => clamp(((p.x - a.x) * u + (p.y - a.y) * v) / length, 0, 1)
    const covered = []
    for (const [p, q] of mask) {
      if (Math.abs(offset(p)) >= epsilon || Math.abs(offset(q)) >= epsilon) continue
      const lo = t(p),
        hi = t(q)
      if (lo !== hi) covered.push([Math.min(lo, hi), Math.max(lo, hi)])
    }
    let start = 0
    for (const [lo, hi] of covered.sort((x, y) => x[0] - y[0])) {
      if ((lo - start) * length >= epsilon) remaining.push([mix(a, b, start), mix(a, b, lo)])
      start = Math.max(start, hi)
    }
    if ((1 - start) * length >= epsilon) remaining.push([mix(a, b, start), b])
  }
  return remaining
}
