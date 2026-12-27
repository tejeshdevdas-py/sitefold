import { ShapeUtils, Vector2 } from 'three'
import { bounds, edges, inside, mix, signed } from './geometry.js'

const eps = 1e-7
const key = (p) => Math.round(p.x * 1000) + ',' + Math.round(p.y * 1000)
export function faceOf(n) {
  return Math.abs(n.x) > Math.abs(n.y) ? (n.x > 0 ? 'right' : 'left') : n.y > 0 ? 'front' : 'back'
}
export function faceU(face, p, box) {
  const x = (p.x - box.x) / box.w,
    y = (p.y - box.y) / box.d
  return { front: x, right: 1 - y, back: 1 - x, left: y }[face]
}

// Corners on the same perimeter share one mitre. Cap nearly parallel returns
// so acute room angles can't drive an overhang beyond the building.
export function corner(p, n, m, d) {
  if (!m) m = n
  const k = d / Math.max(0.25, 1 + n.x * m.x + n.y * m.y)
  return { x: p.x + (n.x + m.x) * k, y: p.y + (n.y + m.y) * k }
}

export function contours(walls) {
  const starts = new Map()
  for (const w of walls) {
    const k = key(w.a)
    if (!starts.has(k)) starts.set(k, [])
    starts.get(k).push(w)
  }
  const unseen = new Set(walls),
    loops = []
  for (const first of walls) {
    if (!unseen.has(first)) continue
    const path = []
    let w = first
    while (w && unseen.delete(w)) {
      path.push(w)
      if (key(w.b) === key(first.a)) break
      const next = starts.get(key(w.b))?.filter((t) => unseen.has(t)) || []
      const turn = (t) => Math.atan2(w.n.x * t.n.y - w.n.y * t.n.x, w.n.x * t.n.x + w.n.y * t.n.y)
      w = next.length > 1 ? next.sort((a, b) => turn(b) - turn(a))[0] : next[0]
    }
    const closed = key(path.at(-1).b) === key(first.a)
    for (let i = 0; i < path.length; i++) {
      const segment = path[i]
      segment.prev = (path[i - 1] || (closed && path.at(-1)))?.n
      segment.next = (path[i + 1] || (closed && path[0]))?.n
    }
    if (closed && path.length > 2) loops.push(path)
  }
  return loops
}

// Discard collinear subdivisions made by doors and adjoining rooms.
function ring(path, distance) {
  return path
    .filter(({ n, prev }) => Math.abs(n.x - prev.x) + Math.abs(n.y - prev.y) > 1e-6)
    .map(({ a, n, prev }) => corner(a, n, prev, distance))
}

function clip(poly, distance) {
  const result = []
  for (const [a, b] of edges(poly)) {
    const u = distance(a),
      v = distance(b)
    if (u <= eps) result.push(a)
    if ((u > eps && v < -eps) || (u < -eps && v > eps)) result.push(mix(a, b, u / (u - v)))
  }
  return result
}

// The pitched deck is the lower envelope of two (gable) or four (hip)
// planes. Clip each footprint triangle at every ridge so holes, recesses
// and courtyards remain open. No rectangular proxy spans separate wings.
function pitches(box, roof) {
  if (roof.type === 'flat') return [{ side: 'flat', value: () => 0 }]
  const hip = roof.type === 'hip' ? roof.hip : 0
  const planes = []
  const x = roof.axis === 'x' ? hip : 0.5
  const y = roof.axis === 'x' ? 0.5 : hip
  if (x > 0)
    planes.push(
      { side: 'left', value: (p) => (p.x - box.x) / (box.w * x) },
      { side: 'right', value: (p) => (box.r - p.x) / (box.w * x) },
    )
  if (y > 0)
    planes.push(
      { side: 'back', value: (p) => (p.y - box.y) / (box.d * y) },
      { side: 'front', value: (p) => (box.b - p.y) / (box.d * y) },
    )
  return planes
}

function sections(a, b, planes, emit) {
  const cuts = [0, 1]
  for (let i = 0; i < planes.length; i++)
    for (let j = i + 1; j < planes.length; j++) {
      const u = planes[i].value(a) - planes[j].value(a)
      const v = planes[i].value(b) - planes[j].value(b)
      if (u * v < 0) cuts.push(u / (u - v))
    }
  cuts.sort((u, v) => u - v)
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] > eps) emit(mix(a, b, cuts[i - 1]), mix(a, b, cuts[i]))
  }
}

function validRings(rings, original) {
  if (rings.some((r, i) => r.length < 3 || (i === 0 ? 1 : -1) * signed(r) < eps)) return false
  // A rectangular light well can collapse and then turn inside out while
  // preserving its winding. Check every expanded edge against its source.
  for (const [i, r] of rings.entries()) {
    const source = edges(original[i])
    if (
      edges(r).some(([a, b], j) => {
        const [c, d] = source[j]
        return (b.x - a.x) * (d.x - c.x) + (b.y - a.y) * (d.y - c.y) <= eps
      })
    )
      return false
  }
  if (rings.slice(1).some((r) => !inside(r[0], rings[0]))) return false
  const lines = rings.flatMap(edges)
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const [a, b] = lines[i],
        [c, d] = lines[j]
      if (cross(a, b, c) * cross(a, b, d) < -eps && cross(c, d, a) * cross(c, d, b) < -eps) return false
    }
  return true
}

function component(paths, roof, height, emit) {
  const original = paths.map((path) => ring(path, 0))
  const walls = paths.map((path) => ring(path, 0.081))
  let span = roof.overhang
  let loops
  // Back off on narrow light wells rather than folding the soffit over.
  for (let i = 0; i < 9; i++) {
    loops = paths.map((path) => ring(path, 0.081 + span))
    if (validRings(loops, original)) break
    span *= 0.5
  }
  if (!validRings(loops, original)) return
  const box = bounds(loops[0]),
    wallBox = bounds(walls[0])
  const planes = pitches(box, roof)
  const depth = roof.type === 'flat' ? 0.128 : Math.min(0.128, roof.rise * 0.4)
  const pitch = roof.type === 'flat' ? 0 : Math.max(0, roof.rise - depth - 0.016)
  const eave = height + depth + 0.016
  const rise = (p) => Math.max(0, Math.min(...planes.map((f) => f.value(p))))
  const top = (p) => eave + pitch * rise(p)
  const points = loops.flat()
  const shapes = loops.map((path) => path.map((p) => new Vector2(p.x, p.y)))
  const triangles = ShapeUtils.triangulateShape(shapes[0], shapes.slice(1))
  for (const tri of triangles) {
    const pts = tri.map((i) => points[i])
    for (const plane of planes) {
      let poly = pts
      for (const other of planes)
        if (plane !== other) poly = clip(poly, (p) => plane.value(p) - other.value(p))
      if (poly.length < 3 || Math.abs(signed(poly)) < eps) continue
      if (signed(poly) > 0) poly.reverse()
      const upper = poly.map((p) => ({
        ...p,
        h: top(p),
        u: faceU(plane.side === 'flat' ? 'front' : plane.side, p, box),
        v: plane.side === 'flat' ? 1 - (p.y - box.y) / box.d : rise(p),
      }))
      emit('slope', plane.side, upper)
      emit('soffit', '', upper.map((p) => ({ ...p, h: p.h - depth })).reverse())
    }
  }
  for (const loop of loops)
    for (const [a, b] of edges(loop)) {
      sections(a, b, planes, (p, q) => {
        const lip = Math.min(0.023, depth * 0.3)
        for (const [part, lo, hi] of [
          ['fascia', -depth, -lip],
          ['drip', -lip, 0],
        ]) {
          emit(part, '', [
            { ...p, h: top(p) + lo },
            { ...p, h: top(p) + hi },
            { ...q, h: top(q) + hi },
            { ...q, h: top(q) + lo },
          ])
        }
      })
    }
  for (const path of paths)
    for (const { a, b, n, prev, next, height: base } of path) {
      const side = faceOf(n)
      const gable = planes.length === 2 && !planes.some((p) => p.side === side)
      const lower = corner(a, n, prev, 0.081),
        higher = corner(b, n, next, 0.081)
      sections(lower, higher, planes, (p, q) => {
        const baseline = height + 0.016 + (pitch * 2 * span) / (roof.axis === 'x' ? box.d : box.w)
        const vtx = (point, h) => ({
          ...point,
          h,
          u: faceU(side, point, wallBox),
          v: Math.max(
            0,
            Math.min(1, (h - baseline) / Math.max(0.001, height + 0.016 + pitch - baseline)),
          ),
        })
        emit(gable ? 'gable' : 'attic', side, [
          vtx(p, base),
          vtx(p, top(p) - depth),
          vtx(q, top(q) - depth),
          vtx(q, base),
        ])
      })
    }
}

// Coordinates here are in metres relative to the upper storey.
export function roofGeometry(paths, roof, height, emit) {
  const shells = [],
    holes = []
  for (const path of paths) {
    const points = path.map((w) => w.a)
    if (signed(points) > 0) shells.push({ points, paths: [path] })
    else holes.push(path)
  }
  shells.sort((a, b) => signed(a.points) - signed(b.points))
  for (const hole of holes) shells.find((s) => inside(hole[0].a, s.points))?.paths.push(hole)
  for (const shell of shells) component(shell.paths, roof, height, emit)
}
