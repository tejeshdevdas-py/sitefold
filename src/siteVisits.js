import { uid, dist, edges, mix, clamp } from './geometry.js'
import { readProject, newProject } from './model.js'
import { snapshot } from './renovation.js'
import { compareLayouts } from './comparison.js'
import { transformFloor } from './stairAlignment.js'
import { roomError } from './operations.js'

export function checkpoint(floor, name) {
  return { ...snapshot(floor, name.trim().slice(0, 100) || 'Site visit'), id: uid() }
}

// Each shared wall can arrive as two or more partially coincident edges.
function runs(floor) {
  const groups = new Map()
  for (const room of floor.rooms)
    for (let [a, b] of edges(room.points)) {
      if (b.x < a.x || (b.x === a.x && b.y < a.y)) [a, b] = [b, a]
      const len = dist(a, b),
        x = (b.x - a.x) / len,
        y = (b.y - a.y) / len,
        h = x * a.y - y * a.x
      const key = [x, y, h].map((v) => Math.round(v * 1e7)).join('/')
      if (!groups.has(key)) groups.set(key, { x, y, h, parts: [] })
      groups.get(key).parts.push([a.x * x + a.y * y, b.x * x + b.y * y])
    }
  const lines = []
  for (const { x, y, h, parts } of groups.values()) {
    const at = (t) => ({ x: t * x - h * y, y: t * y + h * x })
    for (const [a, b] of union(parts)) lines.push([at(a), at(b)])
  }
  return lines
}

function union(ranges) {
  const out = []
  for (const [a, b] of ranges.sort((u, v) => u[0] - v[0])) {
    const last = out.at(-1)
    if (last && a <= last[1] + 1e-7) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

function matches(target, seen, tolerance) {
  const result = { present: [], missing: [] }
  for (const [a, b] of target) {
    const len = dist(a, b),
      x = (b.x - a.x) / len,
      y = (b.y - a.y) / len
    const offset = (p) => (p.x - a.x) * y - (p.y - a.y) * x
    const along = (p) => clamp((p.x - a.x) * x + (p.y - a.y) * y, 0, len)
    const ranges = []
    for (const [p, q] of seen) {
      const u = offset(p),
        v = offset(q)
      if (
        Math.abs(u - v) > dist(p, q) * 0.05234 ||
        Math.max(Math.abs(u), Math.abs(v)) > tolerance + 1e-7
      )
        continue
      const i = along(p),
        j = along(q)
      if (Math.abs(i - j) > 1e-6) ranges.push([Math.min(i, j), Math.max(i, j)])
    }
    const at = (t) => mix(a, b, t / len)
    let cut = 0
    for (const [start, end] of union(ranges)) {
      if (cut < start - 1e-6) result.missing.push([at(cut), at(start)])
      result.present.push([at(start), at(end)])
      cut = end
    }
    if (cut < len - 1e-6) result.missing.push([at(cut), b])
  }
  return result
}
const total = (lines) => lines.reduce((n, [a, b]) => n + dist(a, b), 0)
export function coverage(target, observed, tolerance = 0.05) {
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 0.3)
    throw Error('Choose a wall tolerance between 0 and 30 cm.')
  const a = runs(target),
    b = runs(observed)
  if (a.length * b.length > 4_000_000) throw Error('Compare smaller floors with fewer wall segments.')
  const lines = matches(a, b, tolerance)
  lines.extra = matches(b, a, tolerance).missing
  const length = total(a),
    present = total(lines.present)
  return {
    lines,
    target: length,
    present,
    missing: total(lines.missing),
    extra: total(lines.extra),
    fraction: length ? Math.min(1, present / length) : null,
  }
}
export const compareVisit = (target, observed, tolerance) => ({
  ...coverage(target, observed, tolerance),
  changes: compareLayouts(target, observed),
})

function journal(floor, base) {
  const saved = floor.surveys?.find((s) => s.id === base?.id)
  if (!saved) throw Error('Choose a saved visit as the shared base.')
  return saved
}

export function crewStart(floor, base) {
  const s = journal(floor, base)
  const project = newProject(floor.name + ' · Field copy')
  project.floors = [
    { id: floor.id, name: floor.name, rooms: s.rooms, dimensions: s.dimensions, surveys: [s] },
  ]
  return { sitefold: 1, project }
}

export function crewChanges(floor, base, author) {
  const saved = journal(floor, base)
  return {
    format: 'sitefold-changes',
    version: 1,
    id: uid(),
    author: author.trim().slice(0, 80),
    floorId: floor.id,
    baseId: saved.id,
    base: saved.rooms,
    rooms: snapshot(floor, 'Sharing').rooms,
  }
}

function cleanRooms(floor, rooms) {
  return readProject({ floors: [{ id: floor.id, name: floor.name, dimensions: [], rooms }] }).floors[0]
    .rooms
}
function byId(rooms) {
  return new Map(rooms.map((r) => [r.id, r]))
}
function same(a, b) {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-8
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  )
}
function matchBase(original, other) {
  if (same(original, other)) return null
  if (original.length && original.length === other.length) {
    const [a, b] = other[0].points
    const [c, d] = original[0].points
    const theta = Math.atan2(d.y - c.y, d.x - c.x) - Math.atan2(b.y - a.y, b.x - a.x)
    const cos = Math.cos(theta),
      sin = Math.sin(theta)
    const frame = {
      turn: (theta * 180) / Math.PI,
      dx: c.x - a.x * cos + a.y * sin,
      dy: c.y - a.x * sin - a.y * cos,
    }
    const aligned = transformFloor({ rooms: other, dimensions: [] }, frame)
    if (same(original, aligned.rooms)) return frame
  }
  throw Error('The saved base does not match this file.')
}
export function reviewChanges(floor, file) {
  if (
    file?.format !== 'sitefold-changes' ||
    file.version !== 1 ||
    typeof file.id !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(file.id) ||
    typeof file.author !== 'string' ||
    file.author.length > 80
  )
    throw Error('Choose a Sitefold changes file.')
  if (floor.id !== file.floorId) throw Error('Select the original floor for this change set.')
  if (floor.appliedChanges?.includes(file.id)) throw Error('You already merged this file.')
  const base = journal(floor, { id: file.baseId })
  const clean = (rooms) =>
    cleanRooms(floor, rooms).map((r) => {
      if (r.notes.length || r.camera) throw Error('Only layout data can be shared in change sets.')
      return r
    })
  const original = clean(base.rooms)
  const frame = matchBase(original, clean(file.base))
  const incoming = clean(file.rooms)
  const remote = byId(
      frame ? transformFloor({ rooms: incoming, dimensions: [] }, frame).rooms : incoming,
    ),
    before = byId(original),
    local = byId(clean(snapshot(floor, 'Current').rooms))
  const changes = []
  for (const id of new Set([...before.keys(), ...remote.keys()])) {
    const old = before.get(id),
      mine = local.get(id),
      theirs = remote.get(id)
    if (same(theirs, old) || same(theirs, mine)) continue
    changes.push({ id, mine, theirs, old, conflict: !same(old, mine) })
  }
  return {
    id: file.id,
    base: base.name,
    author: file.author,
    realigned: !!frame,
    changes,
    conflicts: changes.filter((c) => c.conflict),
    source: floor,
  }
}

export function applyChanges(floor, review, decisions) {
  if (floor !== review.source) throw Error('The plan changed. Reopen this file.')
  const rooms = byId(floor.rooms)
  for (const c of review.changes) {
    const choice = Object.hasOwn(decisions, c.id) ? decisions[c.id] : null
    if (c.conflict && !['local', 'incoming'].includes(choice))
      throw Error('Choose which version to use for each conflict.')
    if (choice === 'local') continue
    const notes = rooms.get(c.id)?.notes ?? []
    const camera = rooms.get(c.id)?.camera
    if (c.theirs)
      rooms.set(c.id, {
        ...c.theirs,
        notes,
        ...(camera ? { camera } : {}),
      })
    else {
      if (notes.length) throw Error('Move local notes before accepting this deletion.')
      rooms.delete(c.id)
    }
  }
  const next = {
    ...floor,
    rooms: [...rooms.values()],
    appliedChanges: [...(floor.appliedChanges || []).slice(-199), review.id],
  }
  readProject({ floors: [next] })
  for (const change of review.changes) {
    const room = rooms.get(change.id)
    if (room && room !== floor.rooms.find((r) => r.id === change.id)) {
      const problem = roomError(room, next.rooms)
      if (problem) throw Error(room.name + ' · ' + problem)
    }
  }
  return next
}
