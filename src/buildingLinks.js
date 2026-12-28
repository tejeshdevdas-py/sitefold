import { bounds, commonLength, edges, openingLine } from './geometry.js'
import { connections } from './building.js'
import { roomFinish } from './finishes.js'

function portals(a, b) {
  return a.room.openings.filter(
    (o) =>
      o.type !== 'window' &&
      b.edges.reduce((n, edge) => n + commonLength(openingLine(a.room, o), edge), 0) >= o.width - 1e-6,
  )
}

export function buildingLinks(floors) {
  const nodes = new Map(),
    stairs = new Map()
  const add = (a, b, type, width) => {
    if (!a || !b) return
    a.links.push({ id: b.room.id, type, width })
    b.links.push({ id: a.room.id, type, width })
  }
  for (const floor of floors) {
    const sorted = floor.rooms
      .map((room) => {
        const node = { room, floor, links: [], box: bounds(room.points), edges: edges(room.points) }
        nodes.set(room.id, node)
        for (const i of room.items) if (i.type === 'stairs') stairs.set(i.id, node)
        return node
      })
      .sort((a, b) => a.box.x - b.box.x)
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j]
        if (b.box.x > a.box.r + 1e-7) break
        if (a.box.y > b.box.b + 1e-7 || a.box.b < b.box.y - 1e-7) continue
        const shared = a.edges.reduce(
          (m, l) => m + b.edges.reduce((n, k) => n + commonLength(l, k), 0),
          0,
        )
        if (shared < 1e-6) continue
        const cuts = [...portals(a, b), ...portals(b, a)]
        if (!cuts.length) add(a, b, 'wall', shared)
        for (const c of cuts) add(a, b, c.type, c.width)
      }
    }
  }
  for (let i = 1; i < floors.length; i++) {
    for (const s of connections(floors[i - 1], floors[i]))
      add(stairs.get(s.lowerItemId), stairs.get(s.upperItemId), 'stairs', s.flight.d)
  }
  return nodes
}

export function route(nodes, start, end, width = 0) {
  if (!nodes.has(start) || !nodes.has(end)) return []
  const prev = new Map([[start, null]])
  const queue = [start]
  for (const id of queue) {
    if (id === end) {
      const steps = []
      for (let step = { id: end }; step; step = prev.get(step.id)) steps.push(step)
      return steps.reverse()
    }
    for (const link of nodes.get(id).links) {
      if (link.type === 'wall' || link.width < width || prev.has(link.id)) continue
      prev.set(link.id, { ...link, id })
      queue.push(link.id)
    }
  }
  return []
}
export function linkedData(project, { room, floor }) {
  const scopes = new Set(['room:' + room.id, 'floor:' + floor.id, 'finish:' + roomFinish(room)])
  return {
    visits: (floor.surveys || []).filter((s) => s.rooms.some((o) => o.id === room.id)),
    lines: project.estimate.items.filter((l) => scopes.has(l.scope)),
    photos: room.notes.filter((n) => n.photo).length,
  }
}
