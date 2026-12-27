import {
  area,
  areaText,
  bounds,
  center,
  dist,
  edges,
  factor,
  lengthText,
  mix,
  openingLine,
  pt,
} from './geometry.js'
import { dxfDrawing } from './cadDxf.js'

export { exportIFC } from './cadIfc.js'

// Each supporting line has one sweep, regardless of how many rooms share it.
// Door/window cuts subtract from the union so the other face never fills a gap.
function walls(rooms, emit) {
  const groups = new Map()
  for (const room of rooms) {
    const segments = edges(room.points).map(([a, b]) => {
      const length = dist(a, b)
      let x = (b.x - a.x) / length,
        y = (b.y - a.y) / length
      if (Math.abs(x) < 1e-9 ? y < 0 : x < 0) {
        x = -x
        y = -y
      }
      const h = a.y * x - a.x * y
      const key = [Math.round(x * 1e9), Math.round(y * 1e9), Math.round(h * 1e7)].join('/')
      if (!groups.has(key)) groups.set(key, { x, y, h, events: [] })
      const group = groups.get(key)
      span(group, a, b, false)
      return group
    })
    for (const o of room.openings) span(segments[o.edge], ...openingLine(room, o), true)
  }
  function span(group, a, b, cut) {
    const at = (p) => p.x * group.x + p.y * group.y
    const from = at(a),
      to = at(b)
    group.events.push(
      { at: Math.min(from, to), cut, change: 1 },
      { at: Math.max(from, to), cut, change: -1 },
    )
  }
  for (const { x, y, h, events } of groups.values()) {
    const position = (u) => pt(x * u - y * h, y * u + x * h)
    events.sort((a, b) => a.at - b.at)
    let active = 0,
      gaps = 0,
      last = events[0].at
    for (const event of events) {
      if (active && !gaps && event.at - last > 1e-7) emit(position(last), position(event.at))
      if (event.cut) gaps += event.change
      else active += event.change
      last = event.at
    }
  }
}

function opening(d, room, o) {
  const [a, b] = openingLine(room, o)
  const x = (b.x - a.x) / o.width,
    y = (b.y - a.y) / o.width
  const local = (u, v) => pt(a.x + u * x - v * y, a.y + u * y + v * x)
  if (o.type === 'door') {
    const hinge = o.flip ? b : a
    const angle = (-Math.atan2(y, x) * 180) / Math.PI
    const start = angle - (o.flip ? 180 : 90)
    d.line('A-DOOR', hinge, local(o.flip ? o.width : 0, o.width))
    d.arc('A-DOOR', hinge, o.width, start, start + 90)
  } else if (o.type === 'window') {
    for (const v of [-0.068, 0, 0.068]) d.line('A-GLAZ', local(0, v), local(o.width, v))
    const jambs = [0, 0.055, o.width - 0.055, o.width]
    if (o.width >= 1.4) jambs.push(o.width / 2)
    for (const u of jambs) d.line('A-GLAZ', local(u, -0.068), local(u, 0.068))
  } else {
    for (const u of [0, o.width]) d.line('A-OPEN', local(u, -0.074), local(u, 0.074))
  }
}

function furniture(d, item) {
  const angle = ((item.angle || 0) * Math.PI) / 180
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const at = (u, v) =>
    pt(item.x + u * item.w * c - v * item.d * s, item.y + u * item.w * s + v * item.d * c)
  const box = (left, top, right, bottom) =>
    d.outline('A-FURN', [at(left, top), at(right, top), at(right, bottom), at(left, bottom)])
  box(-0.5, -0.5, 0.5, 0.5)
  if (item.type === 'bed') {
    box(-0.43, -0.44, -0.025, -0.23)
    box(0.025, -0.44, 0.43, -0.23)
    d.line('A-FURN', at(-0.5, -0.16), at(0.5, -0.16))
  } else if (item.type === 'sofa' || item.type === 'chair') {
    box(-0.4, -0.28, 0.4, 0.45)
    if (item.type === 'sofa') d.line('A-FURN', at(0, -0.28), at(0, 0.45))
  } else if (['sink', 'bath', 'rug', 'dining'].includes(item.type)) {
    box(-0.42, -0.38, 0.42, 0.38)
  } else if (item.type === 'shower') {
    d.line('A-FURN', at(-0.5, -0.5), at(0.5, 0.5))
    d.line('A-FURN', at(-0.5, 0.5), at(0.5, -0.5))
  }
}

// The same exterior chains as the plan view, plus the user's free measurements.
function dimensions(rooms, points, box, emit) {
  for (const horizontal of [true, false]) {
    for (const side of [-1, 1]) {
      const extreme = horizontal ? (side < 0 ? box.y : box.b) : side < 0 ? box.x : box.r
      const coordinates = [
        ...new Set(
          points
            .filter((p) => Math.abs((horizontal ? p.y : p.x) - extreme) < 1e-7)
            .map((p) => (horizontal ? p.x : p.y)),
        ),
      ].sort((a, b) => a - b)
      const endpoint = (v) => (horizontal ? pt(v, extreme) : pt(extreme, v))
      for (let i = 1; i < coordinates.length; i++) {
        emit(
          endpoint(coordinates[i - 1]),
          endpoint(coordinates[i]),
          horizontal ? side * 0.48 : -side * 0.48,
        )
      }
    }
  }
  // A rotated plan can have just one corner at each extremum. Dimension the
  // actual inclined outside edges, never an imaginary horizontal bounding box.
  const extreme = (p) => [box.x, box.r].includes(p.x) || [box.y, box.b].includes(p.y)
  for (const room of rooms) {
    for (const [a, b] of edges(room.points)) {
      const dx = b.x - a.x,
        dy = b.y - a.y
      if (Math.abs(dx) < 1e-7 || Math.abs(dy) < 1e-7 || !(extreme(a) || extreme(b))) continue
      if (points.every((p) => dx * (p.y - a.y) - dy * (p.x - a.x) >= -1e-7)) emit(a, b, -0.48)
    }
  }
}

export function exportDXF(floor, units = 'm') {
  const points = floor.rooms.flatMap((r) => r.points)
  const dims = floor.dimensions || []
  const extents = bounds(points.concat(dims.flatMap((m) => [m.a, m.b])))
  const d = dxfDrawing(extents, units, factor(units) / 1000)
  walls(floor.rooms, (a, b) => d.line('A-WALL', a, b))
  for (const room of floor.rooms) {
    for (const o of room.openings) opening(d, room, o)
    for (const item of room.items) furniture(d, item)
    const label = room.label || center(room.points)
    const name = room.name || 'Room'
    const size = bounds(room.points)
    const height = Math.min(
      0.22,
      size.d * 0.2,
      Math.max(0.055, (size.w * 1.35) / Math.max(6, name.length)),
    )
    d.text('A-ROOM', pt(label.x, label.y - height * 0.67), name, height)
    d.text(
      'A-AREA',
      pt(label.x, label.y + height * 0.67),
      areaText(area(room.points), units),
      height * 0.82,
    )
  }
  const measure = (a, b, offset = 0) => {
    const length = dist(a, b)
    if (length < 0.01) return
    const x = (b.x - a.x) / length,
      y = (b.y - a.y) / length
    const along = (p, v) => pt(p.x - y * v, p.y + x * v)
    const left = along(a, offset),
      right = along(b, offset)
    const height = Math.min(0.14, length / 6)
    const deg = (-Math.atan2(y, x) * 180) / Math.PI
    const reverse = deg > 90 || deg < -90
    const mid = along(mix(left, right, 0.5), height * (reverse ? 1 : -1))
    d.dimension(a, b, left, mid, (block) => {
      block.line('A-DIMS', left, right)
      for (const [from, to] of [
        [a, left],
        [b, right],
      ]) {
        const tick = Math.min(0.075, length / 6)
        if (offset)
          block.line(
            'A-DIMS',
            along(from, 0.05 * Math.sign(offset)),
            along(to, tick * Math.sign(offset)),
          )
        const tx = tick * (x + y),
          ty = tick * (y - x)
        block.line('A-DIMS', pt(to.x - tx, to.y - ty), pt(to.x + tx, to.y + ty))
      }
      block.text('A-DIMS', mid, lengthText(length, units), height, reverse ? deg + 180 : deg)
    })
  }
  if (points.length) dimensions(floor.rooms, points, bounds(points), measure)
  for (const { a, b } of dims) measure(a, b)
  return d.finish()
}
