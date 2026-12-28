import { area, clamp, overlaps, rect } from './geometry.js'
import { bounds, wallSegments } from './sceneGeometry.js'
import { alignedStairs } from './stairAlignment.js'
import { fitsObject } from './lidar.js'

// Each flight and both slab penetrations use one footprint. Never triangulate
// a hole that crosses a wall, touches the outside ring, or intersects a second
// stairwell. Unusable markers remain visible so the survey can be corrected.
export function connections(lower, upper) {
  const pairs = alignedStairs(lower, upper)
  if (!pairs.length) return []
  const markers = new Map()
  for (const floor of [lower, upper])
    for (const room of floor.rooms)
      for (const item of room.items) if (item.type === 'stairs') markers.set(item.id, { item, room })
  const links = []
  for (const pair of pairs) {
    const { item: a, room: from } = markers.get(pair.lowerItemId)
    const { item: b, room: to } = markers.get(pair.upperItemId)
    if (!fitsObject(a, from.points) || !fitsObject(b, to.points)) continue
    // Choose the ascent from the measured arrow if one axis is unsigned.
    const angle = ((a.stairUncertain && !b.stairUncertain ? b : a).angle * Math.PI) / 180
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const x = (a.x + b.x) / 2,
      y = (a.y + b.y) / 2
    const w = Math.min(a.w, b.w) - 0.02,
      d = Math.min(a.d, b.d) - 0.02
    if (w < 0.2 || d < 0.1) continue
    const slot = { x, y, w: w + 0.01, d: d + 0.01, angle: (angle * 180) / Math.PI }
    if (!fitsObject(slot, from.points) || !fitsObject(slot, to.points)) continue
    const hole = rect(-w / 2, -d / 2, w, d).map((p) => ({
      x: x + c * p.x - s * p.y,
      y: y + s * p.x + c * p.y,
    }))
    if (links.some((l) => overlaps(l.hole, hole))) continue
    links.push({ ...pair, flight: { x, y, w, d, angle }, hole })
  }
  return links
}

// Elevations use the IFC convention. An empty storey reserves height, but
// has no surfaces to render or pick. Never recenter floors independently.
export function buildingModel(floors) {
  let elevation = 0
  const levels = []
  const models = new Map()
  const flights = floors.map((floor, i) => {
    const next = floors[i + 1]
    return floor.rooms.length && next?.rooms.length ? connections(floor, next) : []
  })
  floors.forEach((floor, index) => {
    if (!floor.rooms.length) {
      elevation += floor.rise ?? 2.7
      return
    }
    // Duplicated floors can share mesh buffers. Exclude photos, project
    // metadata and all identifiers from this comparison.
    const stairs = flights[index],
      landings = flights[index - 1] || []
    const up = new Map(stairs.map((l) => [l.lowerItemId, l.flight]))
    const down = new Map(landings.map((l) => [l.upperItemId, l.flight]))
    const key = JSON.stringify(
      floor.rooms.map((r) => [
        r.kind,
        r.finish,
        r.color,
        r.height,
        r.points.map((p) => [p.x, p.y]),
        r.items.map((i) => {
          const item = [i.type, i.x, i.y, i.w, i.d, i.angle]
          if (i.type === 'stairs') item.push(i.stairUncertain, up.get(i.id), down.get(i.id))
          return item
        }),
        r.openings.map((o) => [o.type, o.width, o.t, o.edge]),
      ]),
    )
    if (!models.has(key)) {
      const points = floor.rooms.flatMap((r) => r.points)
      models.set(key, { extent: bounds(points), walls: wallSegments(floor.rooms), points })
    }
    const height = Math.max(...floor.rooms.map((r) => r.height))
    const areaSum = floor.rooms.reduce((sum, r) => sum + area(r.points), 0)
    levels.push({
      floor,
      index,
      height,
      area: areaSum,
      elevation,
      model: models.get(key),
      stairs,
      landings,
    })
    elevation += floor.rise ?? height
  })
  const extent = bounds([...models.values()].flatMap((m) => m.points))
  const gap = clamp(Math.round(Math.max(extent.w, extent.d) * 1.1) / 2, 2, 30)
  return { levels, extent, gap }
}

export function stack(model, { active, isolated, gap }) {
  const focus = model.levels.find((l) => l.floor.id === active)
  const single = isolated && focus
  const levels = single ? [focus] : model.levels
  const offsets = levels.map((l) => ({ ...l, base: single ? 0 : l.elevation + l.index * gap }))
  const top = offsets.at(-1)
  return {
    levels: offsets,
    extent: single ? focus.model.extent : model.extent,
    height: top ? top.base + top.height : 0,
  }
}

export const bearing = Math.PI / 6
export const elevation = Math.PI / 6

// Keep toolbars outside the fitted model instead of shrinking the canvas.
export function frameBuilding({ extent: w, height: h }, width, height) {
  const compact = width < 690
  const short = height < 400
  const left = compact ? 43 : Math.min(190, width * 0.2)
  const right = compact ? 14 : 48
  const top = short ? 56 : 68
  const bottom = width < 790 ? 115 : 80
  const footprint = w.w * Math.cos(bearing) + w.d * Math.sin(bearing)
  const depth = w.w * Math.sin(bearing) + w.d * Math.cos(bearing)
  const vertical = depth * Math.sin(elevation) + h * Math.cos(elevation)
  const scale =
    Math.min(
      Math.max(50, width - left - right) / (footprint + 0.68),
      Math.max(55, height - top - bottom) / (vertical + 0.72),
    ) * 0.95
  return { scale, dx: (left - right) / 2, dy: (top - bottom) / 2, compact, top, bottom }
}

// Spread labels independently from the projected anchor points when seen
// from above. Keep the active level reachable even on multi-storey towers.
export function placeLabels(anchors, active, frame, height) {
  const spacing = frame.compact ? 37 : 54
  const low = Math.min(frame.top + spacing / 2, height / 2)
  const high = Math.max(height - frame.bottom - spacing / 2, low)
  const capacity = Math.floor((high - low) / spacing) + 1
  const sorted = [...anchors].sort((a, b) => a.y - b.y)
  const current = Math.max(
    0,
    sorted.findIndex((a) => a.id === active),
  )
  const start = clamp(current - Math.floor(capacity / 2), 0, Math.max(0, sorted.length - capacity))
  const visible = sorted.slice(start, start + capacity)
  let next = low
  return visible.map((a, i) => {
    const center = clamp(a.y, next, high - (visible.length - 1 - i) * spacing)
    next = center + spacing
    return { ...a, center }
  })
}
