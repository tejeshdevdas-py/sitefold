import { area, clamp } from './geometry.js'
import { bounds, wallSegments } from './sceneGeometry.js'

// Elevations use the IFC convention. An empty storey reserves height, but
// has no surfaces to render or pick. Never recenter floors independently.
export function buildingModel(floors) {
  let elevation = 0
  const levels = []
  const models = new Map()
  floors.forEach((floor, index) => {
    if (!floor.rooms.length) {
      elevation += 2.7
      return
    }
    // Duplicated floors can share mesh buffers. Exclude photos, project
    // metadata and all identifiers from this comparison.
    const key = JSON.stringify(
      floor.rooms.map((r) => [
        r.kind,
        r.finish,
        r.color,
        r.height,
        r.points.map((p) => [p.x, p.y]),
        r.items.map((i) => [i.type, i.x, i.y, i.w, i.d, i.angle]),
        r.openings.map((o) => [o.type, o.width, o.t, o.edge]),
      ]),
    )
    if (!models.has(key)) {
      const points = floor.rooms.flatMap((r) => r.points)
      models.set(key, { extent: bounds(points), walls: wallSegments(floor.rooms), points })
    }
    const height = Math.max(...floor.rooms.map((r) => r.height))
    const areaSum = floor.rooms.reduce((sum, r) => sum + area(r.points), 0)
    levels.push({ floor, index, height, area: areaSum, elevation, model: models.get(key) })
    elevation += height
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
