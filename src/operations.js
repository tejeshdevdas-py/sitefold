import {
  bounds,
  pt,
  center,
  step,
  clamp,
  overlaps,
  inside,
  validPoly,
  fitsOpening,
  move,
  signed,
  uid,
} from './geometry.js'

export function roomError(room, rooms) {
  if (!validPoly(room.points) || signed(room.points) < 0)
    return 'Keep walls at least 10 cm long and avoid crossing them.'
  const box = bounds(room.points)
  if (box.w > 200 || box.d > 200) return 'Room size is limited to 200 m in each direction.'
  if (rooms.some((r) => r.id !== room.id && overlaps(room.points, r.points)))
    return 'Rooms can share a wall, but their floors cannot overlap.'
  if (
    room.openings.some((o) => !fitsOpening(room, o, [room, ...rooms.filter((r) => r.id !== room.id)]))
  )
    return 'Move or resize the opening first.'
  if (room.notes.some((n) => !inside(n, room.points)))
    return 'That would leave a note outside this room.'
  if (room.items.some((n) => !inside(n, room.points)))
    return 'Move the furniture inside the room first.'
  return ''
}
export function attach(room, rooms) {
  if (!rooms.length) return room
  const b = bounds(rooms.flatMap((r) => r.points)),
    a = bounds(room.points)
  return move(room, b.r - a.x, b.y - a.y)
}
export function scaleRoom(r, w, d) {
  const b = bounds(r.points)
  const map = (p) => ({ ...p, x: b.x + ((p.x - b.x) * w) / b.w, y: b.y + ((p.y - b.y) * d) / b.d })
  return {
    ...r,
    points: r.points.map(map),
    items: r.items.map(map),
    notes: r.notes.map(map),
    ...(r.label ? { label: map(r.label) } : {}),
  }
}
export function snapPoint(p, rooms, limit) {
  const v = pt(step(p.x), step(p.y))
  let bestX = limit,
    bestY = limit
  for (const r of rooms)
    for (const a of r.points) {
      const dx = Math.abs(p.x - a.x),
        dy = Math.abs(p.y - a.y)
      if (dx < bestX) {
        bestX = dx
        v.x = a.x
      }
      if (dy < bestY) {
        bestY = dy
        v.y = a.y
      }
    }
  return v
}
export function dragRoom(room, rooms, dx, dy, limit) {
  let x = step(dx),
    y = step(dy),
    bestX = limit,
    bestY = limit
  for (const r of rooms)
    if (r !== room)
      for (const a of r.points)
        for (const b of room.points) {
          const ex = Math.abs(a.x - b.x - dx),
            ey = Math.abs(a.y - b.y - dy)
          if (ex < bestX) {
            bestX = ex
            x = a.x - b.x
          }
          if (ey < bestY) {
            bestY = ey
            y = a.y - b.y
          }
        }
  return move(room, x, y)
}
export function nearestWall(p, rooms) {
  let best,
    limit = Infinity
  for (const r of rooms)
    for (let edge = 0; edge < r.points.length; edge++) {
      const a = r.points[edge],
        b = r.points[(edge + 1) % r.points.length]
      const dx = b.x - a.x,
        dy = b.y - a.y
      const size = dx * dx + dy * dy
      const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (size || 1), 0, 1)
      const x = a.x + dx * t,
        y = a.y + dy * t,
        d2 = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d2 < limit) {
        limit = d2
        best = { x, y, t, distance: Math.sqrt(d2), r, edge, len: Math.sqrt(size) }
      }
    }
  return best
}
export function placeOpening(wall, type, old) {
  const { edge, len, t } = wall
  const width = old?.width ?? Math.min(len, type === 'window' ? 1.5 : type === 'passage' ? 1.8 : 0.9)
  const dt = width / len / 2
  return { id: old?.id ?? uid(), type, width, edge, t: clamp(t, dt, 1 - dt), flip: old?.flip ?? false }
}
export const replace = (list, obj) => list.map((v) => (v.id === obj.id ? obj : v))
export function adjustLabel(room) {
  return room.label && !inside(room.label, room.points) ? { ...room, label: center(room.points) } : room
}
