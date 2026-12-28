import { commonLength, edges, openingLine, projectOn } from './geometry.js'
import { roomFinish } from './finishes.js'

function previewRoom(floor, id) {
  const room = floor.rooms.find((r) => r.id === id)
  if (!room) return null
  const walls = edges(room.points)
  const openings = []
  for (const other of floor.rooms) {
    for (const o of other.openings) {
      const line = openingLine(other, o)
      walls.forEach(([a, b], edge) => {
        const width = commonLength([a, b], line)
        if (width < 0.05) return
        const t = (projectOn(line[0], a, b).t + projectOn(line[1], a, b).t) / 2
        openings.push({ edge, t, width, type: o.type })
      })
    }
  }
  return {
    name: room.name,
    height: room.height,
    finish: roomFinish(room),
    points: room.points.map(({ x, y }) => ({ x, y })),
    openings,
    items: room.items.map(({ type, x, y, w, d, angle }) => ({ type, x, y, w, d, angle: angle ?? 0 })),
  }
}

export function arPreview(floor, id, reference = floor.baseline) {
  const current = previewRoom(floor, id)
  if (!current) throw Error('Select a room first.')
  const room = reference && previewRoom(reference, id)
  return { version: 1, current, ...(room ? { baseline: { name: reference.name, room } } : {}) }
}
