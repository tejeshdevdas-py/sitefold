import { bounds, edges, pt, rect } from './geometry.js'
import { buildingModel } from './building.js'
import { furniture } from './model.js'

const EPS = 0.000001
export const HALF_WALL = 0.06
export const INFILL_HALF = { door: 0.022, window: 0.025 }
const SLAB = 0.135
const dot = (a, b) => a.x * b.x + a.y * b.y
const at = (a, d, t) => pt(a.x + d.x * t, a.y + d.y * t)
const metricKey = (p) => Math.round(p.x * 1e7) + ',' + Math.round(p.y * 1e7)
const typeOrder = { door: 0, passage: 1, window: 2 }

export function wallProfile(wall, start = wall.start, end = wall.end, half = HALF_WALL) {
  const a = wall.line.at(start)
  const b = wall.line.at(end)
  const n = wall.line.normal
  return [at(a, n, -half), at(b, n, -half), at(b, n, half), at(a, n, half)]
}

function wallsFor(rooms) {
  const lines = []
  const ordered = [...rooms].sort((a, b) => (a.id || '').localeCompare(b.id || ''))
  for (const room of ordered) {
    const openings = new Map()
    const recorded = room.openings || []
    recorded.forEach((opening, index) => {
      if (!openings.has(opening.edge)) openings.set(opening.edge, [])
      openings.get(opening.edge).push({ ...opening, key: opening.id || room.id + ':' + index })
    })
    for (const [index, [a, b]] of edges(room.points).entries()) {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const length = Math.hypot(dx, dy)
      if (length <= EPS) continue
      let line = lines.find((l) => Math.abs(l.distance(a)) < EPS && Math.abs(l.distance(b)) < EPS)
      if (!line) {
        const sign = (Math.abs(dx) >= Math.abs(dy) ? dx : dy) >= 0 ? 1 : -1
        const direction = pt((sign * dx) / length, (sign * dy) / length)
        const normal = pt(-direction.y, direction.x)
        const offset = dot(a, normal)
        const origin = at(pt(0, 0), normal, offset)
        line = {
          direction,
          normal,
          distance: (p) => dot(p, normal) - offset,
          project: (p) => dot(p, direction),
          at: (t) => at(origin, direction, t),
          edges: [],
          openings: [],
        }
        lines.push(line)
      }
      const from = line.project(a)
      const to = line.project(b)
      const start = Math.min(from, to)
      const end = Math.max(from, to)
      const height = room.height
      line.edges.push({ start, end, height })
      for (const o of openings.get(index) || []) {
        const center = from + (to - from) * o.t
        const lo = Math.max(start, center - o.width / 2)
        const hi = Math.min(end, center + o.width / 2)
        const bottom = o.type === 'window' ? Math.min(0.84, height) : 0
        const top = Math.min(o.type === 'window' ? 2.04 : 2.1, height)
        if (hi - lo > EPS && top - bottom > EPS)
          line.openings.push({ ...o, start: lo, end: hi, bottom, top })
      }
    }
  }

  const walls = []
  for (const line of lines) {
    const marks = [...new Set(line.edges.flatMap((e) => [e.start, e.end]))].sort((a, b) => a - b)
    const runs = []
    let wall
    for (let i = 1; i < marks.length; i++) {
      const start = marks[i - 1]
      const end = marks[i]
      if (end - start <= EPS) continue
      const mid = (start + end) / 2
      const height = Math.max(
        0,
        ...line.edges.filter((e) => e.start < mid && mid < e.end).map((e) => e.height),
      )
      if (!height) continue
      if (!wall || start - wall.end > EPS) {
        wall = { line, start, end, spans: [], openings: [] }
        runs.push(wall)
      }
      const prior = wall.spans.at(-1)
      if (prior?.height === height) prior.end = end
      else wall.spans.push({ start, end, height })
      wall.end = end
    }

    // One opening belongs to one whole run, even where an adjoining room
    // starts partway through it. Duplicate survey observations use one void.
    const candidates = line.openings.sort(
      (a, b) =>
        b.end - b.start - (a.end - a.start) ||
        typeOrder[a.type] - typeOrder[b.type] ||
        a.key.localeCompare(b.key),
    )
    for (const r of runs) {
      r.key = metricKey(line.at(r.start)) + '/' + metricKey(line.at(r.end))
      for (const o of candidates) {
        if (
          o.start >= r.start - EPS &&
          o.end <= r.end + EPS &&
          !r.openings.some((p) => Math.min(p.end, o.end) - Math.max(p.start, o.start) > EPS)
        )
          r.openings.push(o)
      }
    }
    walls.push(...runs)
  }

  for (const wall of walls) {
    for (const [side, sign] of [
      ['start', 1],
      ['end', -1],
    ]) {
      const endpoint = wall.line.at(wall[side])
      const span = sign > 0 ? wall.spans[0] : wall.spans.at(-1)
      const trunk = walls.find((other) => {
        if (other.line === wall.line || Math.abs(other.line.distance(endpoint)) > EPS) return false
        const u = other.line.project(endpoint)
        return (
          u > other.start + EPS &&
          u < other.end - EPS &&
          other.spans.some((s) => s.start <= u && s.end >= u && s.height >= span.height) &&
          !other.openings.some((o) => o.start < u + HALF_WALL && o.end > u - HALF_WALL)
        )
      })
      if (!trunk) continue
      const sine = Math.abs(dot(wall.line.direction, trunk.line.normal))
      if (sine < 1 - EPS) continue
      const trim = HALF_WALL / sine
      if (span.end - span.start <= trim + EPS) continue
      if (wall.openings.some((o) => Math.abs(o[side] - wall[side]) < trim + EPS)) continue
      wall[side] += sign * trim
      span[side] = wall[side]
    }
  }
  return walls.sort((a, b) => a.key.localeCompare(b.key))
}

const fixedFixtures = {
  bath: ['IFCSANITARYTERMINAL', 'BATH', 0, 0.55],
  shower: ['IFCSANITARYTERMINAL', 'SHOWER', 0, 2.03],
  sink: ['IFCSANITARYTERMINAL', 'SINK', 0.72, 0.22],
  toilet: ['IFCSANITARYTERMINAL', 'TOILETPAN', 0, 0.76],
  fridge: ['IFCELECTRICAPPLIANCE', 'REFRIGERATOR', 0, 1.83],
  stove: ['IFCELECTRICAPPLIANCE', 'ELECTRICCOOKER', 0, 0.91],
}

const furnitureHeights = {
  bed: 0.56,
  chair: 0.92,
  counter: 0.91,
  desk: 0.76,
  dining: 0.79,
  nightstand: 0.54,
  plant: 0.9,
  rug: 0.015,
  sofa: 0.88,
  table: 0.46,
  tv: 0.76,
  wardrobe: 2.08,
}

function itemPoint(item, x, y) {
  const angle = ((item.angle || 0) * Math.PI) / 180
  return pt(
    item.x + x * Math.cos(angle) - y * Math.sin(angle),
    item.y + x * Math.sin(angle) + y * Math.cos(angle),
  )
}

function fixture(item, index, room) {
  const [entity, type, bottom, height] = fixedFixtures[item.type] || [
    'IFCFURNITURE',
    'NOTDEFINED',
    0,
    furnitureHeights[item.type] || 0.8,
  ]
  const base = Math.min(bottom, room.height / 2)
  return {
    key: item.id || room.id + ':' + index,
    name: furniture[item.type]?.[0] || 'Fixture',
    entity,
    type,
    bottom: base,
    top: Math.min(base + height, room.height),
    points: rect(-item.w / 2, -item.d / 2, item.w, item.d).map((p) => itemPoint(item, p.x, p.y)),
  }
}

export function physicalBuilding(floors) {
  // The IFC entry point also accepts older bare room outlines.
  const plans = floors.map((floor) => ({
    ...floor,
    rooms: floor.rooms.map((room, index) => ({
      ...room,
      id: room.id || 'anonymous:' + index,
      items: room.items || [],
      openings: room.openings || [],
    })),
  }))
  const { levels: drawn } = buildingModel(plans)
  const byIndex = new Map(drawn.map((level) => [level.index, level]))
  let elevation = 0
  const levels = plans.map((floor, index) => {
    const measured = byIndex.get(index)
    const height = measured?.height ?? 2.7
    const riseToNext = Number.isFinite(floor.rise) && floor.rise > 0 ? floor.rise : height
    const landings = new Map(measured?.landings.map((l) => [l.upperItemId, l]))
    const flights = new Map(measured?.stairs.map((l) => [l.lowerItemId, l]))
    const level = {
      floor,
      elevation,
      height,
      walls: wallsFor(floor.rooms),
      slabs: [],
      fixtures: [],
      stairs: [],
    }
    floor.rooms.forEach((room, roomIndex) => {
      const key = room.id || String(roomIndex)
      const holes = []
      for (const [i, item] of (room.items || []).entries()) {
        const landing = landings.get(item.id)
        const flight = flights.get(item.id)
        if (landing) holes.push({ key: landing.upperItemId, points: landing.hole })
        if (flight && !level.stairs.some((stair) => stair.key === flight.lowerItemId)) {
          const n = Math.min(96, Math.max(2, Math.round(riseToNext / 0.175)))
          const { w, d } = flight.flight
          const run = w / n
          const rise = riseToNext / n
          const a = itemPoint(flight.flight, -w / 2, -d / 2)
          const b = itemPoint(flight.flight, w / 2, -d / 2)
          const far = itemPoint(flight.flight, -w / 2, d / 2)
          const profile = [
            { x: 0, z: 0 },
            { x: w, z: 0 },
          ]
          for (let i = n; i >= 1; i--) {
            profile.push({ x: i * run, z: i * rise }, { x: (i - 1) * run, z: i * rise })
          }
          level.stairs.push({ key: flight.lowerItemId, a, b, far, profile, n, run, rise })
        }
        if (item.type !== 'stairs') level.fixtures.push(fixture(item, i, room))
      }
      level.slabs.push({ key, name: room.name, points: room.points, bottom: -SLAB, top: 0, holes })
    })
    elevation += riseToNext
    return level
  })
  const points = levels.flatMap((level) => level.slabs.flatMap((slab) => slab.points))
  return { levels, extent: bounds(points), hasGeometry: points.length > 0 }
}

export function wallBlocks(wall) {
  const marks = [...new Set([...wall.spans, ...wall.openings].flatMap((o) => [o.start, o.end]))].sort(
    (a, b) => a - b,
  )
  const blocks = []
  for (let i = 1; i < marks.length; i++) {
    const start = marks[i - 1]
    const end = marks[i]
    if (end - start <= EPS) continue
    const mid = (start + end) / 2
    const span = wall.spans.find((s) => s.start < mid && mid < s.end)
    if (!span) continue
    const opening = wall.openings.find((o) => o.start < mid && mid < o.end)
    const points = wallProfile(wall, start, end)
    if (!opening) blocks.push({ points, bottom: 0, top: span.height, type: 'wall' })
    else {
      if (opening.bottom > EPS) blocks.push({ points, bottom: 0, top: opening.bottom, type: 'wall' })
      if (span.height - opening.top > EPS)
        blocks.push({ points, bottom: opening.top, top: span.height, type: 'wall' })
    }
  }
  return blocks
}
