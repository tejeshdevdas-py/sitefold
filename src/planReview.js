import {
  bounds,
  commonLength,
  dist,
  edges,
  inside,
  mix,
  openingLine,
  projectOn,
  pt,
} from './geometry.js'
import { furniture } from './model.js'

// Coordinates are metres. Ignore ordinary sub-centimetre placement differences
// for furniture, but keep the tighter tolerances used by the shared-wall model.
const EPS = 1e-7
const TOUCH = 0.01
const GAP = 0.06
const origin = pt(0, 0)
const near = (a, b, margin = 0) =>
  a.x <= b.r + margin && b.x <= a.r + margin && a.y <= b.b + margin && b.y <= a.b + margin
const name = (room) => room.name || 'Unnamed room'
const label = (item) => furniture[item.type]?.[0] || 'Furniture'
const distance = (m, units) =>
  units === 'ft' ? +(m / 0.0254).toFixed(2) + ' in' : Math.round(m * 1000) + ' mm'

function footprint(item) {
  const radians = ((item.angle || 0) * Math.PI) / 180
  const c = Math.cos(radians),
    s = Math.sin(radians)
  const w = item.w / 2,
    h = item.d / 2
  const points = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ].map(([x, y]) => pt(item.x + c * x - s * y, item.y + s * x + c * y))
  const local = (p) =>
    pt(c * (p.x - item.x) + s * (p.y - item.y), -s * (p.x - item.x) + c * (p.y - item.y))
  return { item, points, local, w, h, box: bounds(points) }
}

// Slab clipping finds a wall crossing a concave notch even if every furniture
// corner and the centre are inside the room. A flush edge is intentional.
function cutsInterior(shape, wall) {
  const a = shape.local(wall[0]),
    b = shape.local(wall[1])
  let low = 0,
    high = 1
  for (const [axis, extent] of [
    ['x', shape.w],
    ['y', shape.h],
  ]) {
    const half = extent - Math.min(TOUCH, extent / 4)
    const delta = b[axis] - a[axis]
    if (Math.abs(delta) < EPS) {
      if (Math.abs(a[axis]) >= half) return false
    } else {
      const start = (-half - a[axis]) / delta,
        end = (half - a[axis]) / delta
      low = Math.max(low, Math.min(start, end))
      high = Math.min(high, Math.max(start, end))
      if (high - low <= EPS) return false
    }
  }
  return true
}

function extendsOutside(shape, data) {
  if (!inside(shape.item, data.room.points)) return true
  return data.walls.some((wall) => near(wall.box, shape.box) && cutsInterior(shape, wall.line))
}

function clip(points, axis) {
  const result = []
  for (const [a, b] of edges(points)) {
    const from = a[axis] - TOUCH,
      to = b[axis] - TOUCH
    if (from >= 0) result.push(a)
    if (from >= 0 !== to >= 0) result.push(mix(a, b, from / (from - to)))
  }
  return result
}

// Work in the hinge frame. Only the part of a footprint or wall inside the
// opening's quarter-plane can intersect the swept disk.
function obstruction(opening, walls, solids, flip) {
  const [a, b] = opening.line
  const { width, edge } = opening.data
  const x = (b.x - a.x) / width,
    y = (b.y - a.y) / width
  const hinge = flip ? b : a
  const local = (p) => {
    const dx = p.x - hinge.x,
      dy = p.y - hinge.y
    return pt((flip ? -1 : 1) * (dx * x + dy * y), dy * x - dx * y)
  }
  const hits = (points) => {
    const quarter = clip(clip(points.map(local), 'x'), 'y')
    return edges(quarter).some(([p, q]) => projectOn(origin, p, q).distance < width - TOUCH)
  }
  const wall = walls.find(
    (w) =>
      w.index !== edge &&
      projectOn(hinge, ...w.line).distance < width - TOUCH &&
      solidSections(w).some(hits),
  )
  if (wall) return 'wall ' + (wall.index + 1)
  const item = solids.find(
    (shape) => dist(hinge, shape.item) <= width + Math.hypot(shape.w, shape.h) && hits(shape.points),
  )
  if (item) return label(item.item).toLowerCase()
}

function wallRecord(line, index) {
  const [a, b] = line,
    len = dist(a, b)
  return { line, index, len, box: bounds(line), x: (b.x - a.x) / len, y: (b.y - a.y) / len, cuts: [] }
}

// A swinging leaf may pass through a passage on the opposite wall of a small
// room. Keep solid segments only, including the sill under any window.
function solidSections(wall) {
  if (!wall.cuts.length) return [wall.line]
  if (wall.sections) return wall.sections
  const spans = wall.cuts.map((line) =>
    line.map((p) => projectOn(p, ...wall.line).t).sort((a, b) => a - b),
  )
  const at = (t) => mix(...wall.line, t)
  let start = 0
  wall.sections = []
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    if (a > start + EPS) wall.sections.push([at(start), at(a)])
    start = Math.max(start, b)
  }
  if (start < 1 - EPS) wall.sections.push([at(start), at(1)])
  return wall.sections
}

// Opposing edges need an appreciable common run. Reserve larger clearances for
// intentional cavities and ignore small offsets from numerical projection.
function separation(first, second) {
  const {
    x,
    y,
    len,
    line: [a],
  } = first
  if (first.x * second.x + first.y * second.y > -0.9986) return null
  const [p, q] = second.line.map((b) =>
    pt((b.x - a.x) * x + (b.y - a.y) * y, (b.x - a.x) * y - (b.y - a.y) * x),
  )
  const lo = Math.max(0, q.x),
    hi = Math.min(len, p.x)
  const run = hi - lo
  if (run < 0.6) return null
  const gap = (u) => q.y + ((p.y - q.y) * (u - q.x)) / (p.x - q.x)
  const low = Math.min(gap(lo), gap(hi)),
    high = Math.max(gap(lo), gap(hi))
  if (low < -EPS || high < 0.002 || high > GAP + EPS) return null
  return { low: Math.max(0, low), high, run, first, second }
}

function facesGap(opening, wall, other) {
  if (opening.data.edge !== wall.index || opening.data.type === 'window') return false
  const [a, b] = other.line
  const from = projectOn(a, ...opening.line).t
  const to = projectOn(b, ...opening.line).t
  return Math.abs(from - to) * opening.data.width > 0.002
}

function roomData(room) {
  const walls = edges(room.points).map(wallRecord)
  const openings = room.openings.map((data) => {
    const line = openingLine(room, data)
    if (data.type !== 'window') walls[data.edge].cuts.push(line)
    return { data, line, box: bounds(line), connections: [], corner: false, nearGap: false }
  })
  return {
    room,
    walls,
    openings,
    box: bounds(room.points),
    links: new Set(),
    entry: false,
    uncertain: false,
  }
}

// An opening can be owned by just one room. Sum across consecutive collinear
// segments, so a redundant vertex on the other side is not a new partition.
function contact(owner, neighbor) {
  for (const opening of owner.openings) {
    if (!near(opening.box, neighbor.box, EPS)) continue
    let shared = 0
    for (const wall of neighbor.walls) {
      if (!near(opening.box, wall.box, EPS)) continue
      const length = commonLength(opening.line, wall.line)
      if (length > EPS && opening.data.type !== 'window') wall.cuts.push(opening.line)
      shared += length
      const point = projectOn(wall.line[0], ...opening.line)
      const margin = Math.min(point.t, 1 - point.t) * opening.data.width
      if (point.distance < EPS && margin > 0.002) {
        const [p, q] = opening.line
        const cross = (wall.line[1].x - p.x) * (q.y - p.y) - (wall.line[1].y - p.y) * (q.x - p.x)
        if (Math.abs(cross) > EPS * opening.data.width) opening.corner = true
      }
    }
    if (shared > EPS) opening.connections.push({ neighbor, shared })
  }
}

function compareRooms(left, right, units, report) {
  if (near(left.box, right.box, EPS)) {
    contact(left, right)
    contact(right, left)
  }
  let best
  for (const first of left.walls) {
    if (!near(first.box, right.box, GAP)) continue
    for (const second of right.walls) {
      if (!near(first.box, second.box, GAP)) continue
      const gap = separation(first, second)
      if (!gap) continue
      for (const [side, wall, other] of [
        [left, first, second],
        [right, second, first],
      ]) {
        for (const opening of side.openings) {
          if (facesGap(opening, wall, other)) {
            opening.nearGap = true
            // Until this gap is fixed the missing link is explained by the wall finding.
            const across = side === left ? right : left
            across.uncertain = true
          }
        }
      }
      if (!best || gap.run > best.run) best = gap
    }
  }
  if (!best) return
  const skew = best.high - best.low > 0.005
  const width = skew
    ? distance(best.low, units) + ' to ' + distance(best.high, units)
    : distance((best.low + best.high) / 2, units)
  report(
    left,
    { wall: best.first.index },
    skew ? 'skew' : 'gap',
    'walls',
    'check',
    skew ? 'Walls drift apart' : 'Narrow gap between walls',
    'Wall ' +
      (best.second.index + 1) +
      ' in ' +
      name(right.room) +
      ' is ' +
      width +
      ' away. If these rooms share a wall, snap the edges together.',
    right.room.id,
  )
}

function reviewOpenings(record, report) {
  const shapes = record.room.items.map(footprint)
  const solids = shapes.filter((shape) => shape.item.type !== 'rug')
  for (const shape of shapes) {
    if (extendsOutside(shape, record)) {
      report(
        record,
        { item: shape.item.id },
        'outside',
        'furniture',
        'conflict',
        label(shape.item) + ' crosses the room outline',
        'Move, rotate or resize the footprint so it fits inside the room.',
      )
    }
  }
  for (const opening of record.openings) {
    const { data: o, connections } = opening
    const first = connections[0]
    const broken = opening.corner || connections.length > 1 || (first && first.shared < o.width - 0.002)
    if (broken) {
      const title = { door: 'Door', window: 'Window', passage: 'Passage' }[o.type]
      report(
        record,
        { opening: o.id },
        'junction',
        'openings',
        'conflict',
        title + ' meets a wall junction',
        'Another wall ends inside this opening. Move or narrow the opening to clear the junction.',
      )
    }
    if (o.type === 'window') continue
    if (broken || (!first && opening.nearGap)) {
      // Avoid duplicate access warnings until the uncertain edge is resolved.
      record.uncertain = true
      for (const c of connections) c.neighbor.uncertain = true
    } else if (first) {
      record.links.add(first.neighbor)
      first.neighbor.links.add(record)
    } else record.entry = true
    if (o.type !== 'door') continue
    const hit = obstruction(opening, record.walls, solids, o.flip)
    if (hit) {
      const reverse = obstruction(opening, record.walls, solids, !o.flip)
      report(
        record,
        { opening: o.id },
        'swing',
        'openings',
        'conflict',
        'Door swings into ' + hit,
        reverse
          ? 'Both hinge positions are blocked. Shift the opening or adjust the layout around it.'
          : 'Flipping the hinge clears the wall and furniture outlines in this room.',
      )
    }
  }
}

function access(records, firstFloor, report) {
  const seen = new Set(),
    groups = []
  for (const record of records) {
    if (seen.has(record)) continue
    const group = [record]
    seen.add(record)
    for (const current of group) {
      for (const neighbor of current.links) {
        if (!seen.has(neighbor)) {
          seen.add(neighbor)
          group.push(neighbor)
        }
      }
    }
    groups.push(group)
  }
  const hasEntry = records.some((r) => r.entry)
  const largest = groups.reduce((a, b) => (a.length >= b.length ? a : b), [])
  if (firstFloor && !hasEntry && !records.some((r) => r.uncertain) && largest.length) {
    report(
      largest[0],
      {},
      'entry',
      'access',
      'check',
      'No exterior entry drawn',
      'No door or passage leads outside the drawn rooms on this floor. Add an entrance if the plan is complete.',
    )
  }
  for (const group of groups) {
    if (group.some((r) => r.entry || r.uncertain) || (!hasEntry && group === largest)) continue
    const single = group.length === 1
    const target = hasEntry ? 'an exterior entry' : 'the main group of rooms'
    report(
      group[0],
      {},
      'disconnected',
      'access',
      'check',
      single ? 'Room has no connected path' : group.length + ' rooms form a separate group',
      'No drawn door or passage links ' +
        (single ? 'this room' : 'this group') +
        ' to ' +
        target +
        '. Check the shared walls for a missing opening.',
    )
  }
}

export function reviewProject(project, units = 'm') {
  const results = []
  for (const [index, floor] of project.floors.entries()) {
    const report = (record, where, kind, category, severity, title, detail, related = '') => {
      const room = record.room
      results.push({
        id: [floor.id, room.id, kind, where.item ?? where.opening ?? where.wall ?? '', related].join(
          ':',
        ),
        kind,
        category,
        severity,
        title,
        detail,
        floorId: floor.id,
        floorName: floor.name || 'Unnamed floor',
        roomName: name(room),
        selection: { room: room.id, ...where },
      })
    }
    const records = floor.rooms.map(roomData)
    const order = [...records].sort((a, b) => a.box.x - b.box.x)
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < order.length && order[j].box.x <= order[i].box.r + GAP; j++) {
        if (near(order[i].box, order[j].box, GAP)) compareRooms(order[i], order[j], units, report)
      }
    }
    for (const record of records) reviewOpenings(record, report)
    access(records, index === 0, report)
  }
  return results.sort((a, b) => Number(b.severity === 'conflict') - Number(a.severity === 'conflict'))
}
