import { area, bounds, center, dist, edges, inside, projectOn, signed } from './geometry.js'
import { adjustLabel, roomError } from './operations.js'
import { wallGroup } from './walls.js'

export const FORM_NAMES = {
  arc: 'Arc wall',
  arch: 'Arched opening',
  vault: 'Barrel vault',
  spiral: 'Spiral stair',
}

export function wallFrame(room, index) {
  const edge = edges(room.points)[index]
  if (!edge) throw Error('Select a wall in this room.')
  const [a, b] = edge
  const length = dist(a, b)
  const dx = (b.x - a.x) / length
  const dy = (b.y - a.y) / length
  const sign = Math.sign(signed(room.points))
  return {
    a,
    b,
    length,
    dx,
    dy,
    at(along, outward = 0) {
      return {
        x: a.x + dx * along + sign * dy * outward,
        y: a.y + dy * along - sign * dx * outward,
      }
    },
  }
}

export function circularArc(chord, rise) {
  const half = chord / 2
  const radius = (half * half + rise * rise) / (2 * rise)
  const halfAngle = 2 * Math.atan2(rise, half)
  return {
    radius,
    halfAngle,
    length: 2 * radius * halfAngle,
    at(t) {
      const angle = (2 * t - 1) * halfAngle
      const x = t === 0 ? 0 : t === 1 ? chord : half + radius * Math.sin(angle)
      const y = t === 0 || t === 1 ? 0 : rise - 2 * radius * Math.sin(angle / 2) ** 2
      return { x, y, angle }
    },
    segments(error) {
      const angle = 2 * Math.asin(Math.sqrt(Math.min(1, error / (2 * radius))))
      return Math.max(2, Math.ceil(halfAngle / angle))
    },
  }
}

export function stairSite(room) {
  const outline = edges(room.points)
  const box = bounds(room.points)
  const clearance = (p) => Math.min(...outline.map(([a, b]) => projectOn(p, a, b).distance))
  let p = center(room.points)
  let radius = inside(p, room.points) ? clearance(p) : 0
  for (let x = 1; x < 20; x++) {
    for (let y = 1; y < 20; y++) {
      const candidate = { x: box.x + (box.w * x) / 20, y: box.y + (box.d * y) / 20 }
      if (!inside(candidate, room.points)) continue
      const available = clearance(candidate)
      if (available <= radius) continue
      radius = available
      p = candidate
    }
  }
  return { ...p, diameter: Math.max(0, 2 * radius - 0.1) }
}

export function wallIsAttached(floor, room, edge) {
  const group = wallGroup(floor.rooms, room.id, edge)
  if (group.linked.size > 1) return true
  const { a, b } = group
  return floor.rooms.some(
    (other) =>
      other.id !== room.id &&
      other.points.some((p) => {
        const { t, distance } = projectOn(p, a, b)
        return t > 1e-7 && t < 1 - 1e-7 && distance < 1e-7
      }),
  )
}

export function formDefaults(room, floor) {
  const walls = edges(room.points)
    .map(([a, b], index) => ({ index, length: dist(a, b) }))
    .sort((a, b) => b.length - a.length)
  const clearWall = walls.find(
    ({ index }) => room.openings.every((o) => o.edge !== index) && !wallIsAttached(floor, room, index),
  )
  const arcWall = clearWall ?? walls[0]
  const opening = room.openings.find((o) => o.type !== 'window') ?? room.openings[0]
  const archWall = opening ? walls.find((w) => w.index === opening.edge) : walls[0]
  const width = opening?.width ?? Math.min(1.2, archWall.length * 0.72)
  const sill = opening?.type === 'window' ? Math.min(0.9, room.height / 3) : 0
  const rise = Math.min(width * 0.4, (room.height - sill) * 0.25)
  return {
    arc: {
      edge: arcWall.index,
      rise: Math.min(0.6, arcWall.length * 0.18),
      direction: 'outward',
      thickness: 0.16,
    },
    arch: {
      edge: archWall.index,
      position: (opening?.t ?? 0.5) * 100,
      width,
      sill,
      jamb: Math.min(1.75, (room.height - sill - rise) * 0.82),
      rise,
      thickness: 0.16,
    },
    vault: {
      edge: walls[0].index,
      rise: Math.min(0.95, room.height * 0.36),
      thickness: 0.15,
    },
    spiral: {
      diameter: Math.min(2.1, stairSite(room).diameter),
      height: room.height,
      steps: Math.max(3, Math.min(48, Math.ceil(room.height / 0.185))),
      sweep: 300,
      start: 0,
      direction: 'clockwise',
    },
  }
}

export function applyArcWall(floor, roomId, settings) {
  const room = floor.rooms.find((r) => r.id === roomId)
  if (!room) throw Error('Select a room in the current floor.')
  const { edge, rise, direction } = settings
  const wall = wallFrame(room, edge)
  if (!Number.isFinite(rise) || rise <= 0 || rise > wall.length * 0.45)
    throw Error('The bow must be positive and no more than 45% of the wall span.')
  if (!['outward', 'inward'].includes(direction)) throw Error('Select a bow direction.')
  if (room.openings.some((o) => o.edge === edge))
    throw Error('Move the doors and windows off this wall before applying the arc.')
  if (wallIsAttached(floor, room, edge))
    throw Error('This wall meets another room. Pick a freestanding wall.')
  const arc = circularArc(wall.length, rise)
  const count = arc.segments(0.01)
  if (room.points.length + count - 1 > 200 || 2 * arc.radius * Math.sin(arc.halfAngle / count) < 0.1) {
    throw Error('The arc cannot fit the plan’s vertex and 10 cm wall limits.')
  }
  const insert = Array.from({ length: count - 1 }, (_, i) => {
    const p = arc.at((i + 1) / count)
    return wall.at(p.x, p.y * (direction === 'outward' ? 1 : -1))
  })
  if (insert.some((p) => Math.max(Math.abs(p.x), Math.abs(p.y)) > 10000))
    throw Error('The curve would exceed the plan limits.')
  const next = adjustLabel({
    ...room,
    points: [...room.points.slice(0, edge + 1), ...insert, ...room.points.slice(edge + 1)],
    openings: room.openings.map((o) => (o.edge > edge ? { ...o, edge: o.edge + insert.length } : o)),
  })
  const rooms = floor.rooms.map((r) => (r.id === roomId ? next : r))
  const error = roomError(next, rooms)
  if (error) throw Error(error)
  return {
    floor: { ...floor, rooms },
    segments: count,
    areaDelta: area(next.points) - area(room.points),
  }
}

export function packFormSettings(kind, settings) {
  return JSON.stringify({ format: 'Sitefold form', version: 1, kind, settings }, null, 2)
}

export function unpackFormSettings(source, defaults) {
  const parsed = JSON.parse(source)
  if (
    parsed?.format !== 'Sitefold form' ||
    parsed.version !== 1 ||
    !Object.hasOwn(defaults, parsed.kind)
  )
    throw Error('Choose a Sitefold form settings file.')
  const { kind, settings } = parsed
  const entries = Object.entries(defaults[kind])
  if (
    !settings ||
    entries.some(([key, fallback]) =>
      typeof fallback === 'number'
        ? !Number.isFinite(settings[key])
        : typeof settings[key] !== typeof fallback,
    )
  ) {
    throw Error('The form settings file has missing or invalid values.')
  }
  return { kind, settings: Object.fromEntries(entries.map(([key]) => [key, settings[key]])) }
}
