import { bounds, commonLength, dist, edges, mix, openingLine, overlaps, pt } from './geometry.js'
import { parseLidar } from './lidar.js'
import { roomError } from './operations.js'

export const maxScans = 12
const widthTolerance = 0.12
const eps = 1e-7
const beamWidth = 8
const delta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b))
const angleOf = (a, b) => Math.atan2(b.y - a.y, b.x - a.x)
const across = (w, p) => (p.x - w.a.x) * w.u + (p.y - w.a.y) * w.v
const at = (w, t) => pt(w.a.x + w.u * t, w.a.y + w.v * t)
const pointsMatch = (a, b) => Math.abs(a.x - b.x) < 0.012 && Math.abs(a.y - b.y) < 0.012

// A rigid transform only. Scaling or reflecting a room would invalidate the survey.
function pose(from, to, radians) {
  const c = Math.cos(radians),
    s = Math.sin(radians)
  function apply(p) {
    const x = p.x - from.x,
      y = p.y - from.y
    return pt(to.x + x * c - y * s, to.y + x * s + y * c)
  }
  return { radians, apply }
}

function transform(r, frame) {
  const turn = (frame.radians * 180) / Math.PI
  return {
    ...r,
    points: r.points.map(frame.apply),
    items: r.items.map((o) => ({
      ...o,
      ...frame.apply(o),
      angle: (((o.angle + turn) % 360) + 360) % 360,
    })),
    notes: r.notes.map((n) => ({ ...n, ...frame.apply(n) })),
    ...(r.label ? { label: frame.apply(r.label) } : {}),
  }
}

function describe(room, index, frame) {
  const walls = edges(room.points).map(([a, b], edge) => {
    const len = dist(a, b)
    return {
      a,
      b,
      edge,
      len,
      u: (b.x - a.x) / len,
      v: (b.y - a.y) / len,
      angle: angleOf(a, b),
      mid: mix(a, b, 0.5),
    }
  })
  const features = room.openings.map((o) => {
    const wall = walls[o.edge]
    return { ...o, wall, line: openingLine(room, o), mid: mix(wall.a, wall.b, o.t) }
  })
  return {
    room,
    index,
    frame,
    walls,
    features,
    portals: features.filter((o) => o.type !== 'window'),
    box: bounds(room.points),
  }
}

function root(source) {
  // A shared session retains one frame for the whole building, including its heading.
  const frame = pose(pt(source.box.x, source.box.y), pt(0, 0), 0)
  return describe(transform(source.room, frame), source.index, frame)
}

function intersection(moving, wall, frame) {
  const a = across(wall, frame.apply(moving.b))
  const b = a + moving.len
  const start = Math.max(0, a),
    end = Math.min(wall.len, b)
  return {
    a: at(wall, start),
    b: at(wall, end),
    length: end - start,
    flush: Number(Math.abs(a) < 0.065) + Number(Math.abs(b - wall.len) < 0.065),
  }
}

function* candidates(source, target, guess, pin, uncertain) {
  const pinned = pin != null
  if (pinned && pin.target !== target.index) return
  const build = (moving, wall, from, to, method, score, review = false) => {
    // Clockwise boundaries must face in opposite directions across the join.
    const radians = delta(wall.angle + Math.PI, moving.angle)
    const frame = pose(from, to, radians)
    const contact = intersection(moving, wall, frame)
    if (contact.length < Math.min(0.5, Math.min(wall.len, moving.len) * 0.75)) return
    const coverage = contact.length / Math.min(wall.len, moving.len)
    let adjustment = 0
    if (guess && !pinned) {
      const turn = Math.abs(delta(guess.radians, radians))
      adjustment = dist(guess.apply(from), to)
      if (turn > Math.PI / 30 || adjustment > 0.38) return
      score += 12 - adjustment * 12 - turn * 36
      review ||= adjustment > 0.26 || turn > Math.PI / 60
    }
    return {
      frame,
      method,
      review,
      edge: moving.edge,
      otherEdge: wall.edge,
      a: contact.a,
      b: contact.b,
      score: score + 3 * contact.flush + 5 * coverage,
      adjustment,
    }
  }
  if (pinned && pin.align !== 'door') {
    const a = source.walls[pin.edge],
      b = target.walls[pin.otherEdge]
    if (!a || !b || !['start', 'center', 'end'].includes(pin.align)) return
    const part = pin.align === 'start' ? 0 : pin.align === 'end' ? 1 : 0.5
    const offset = pin.offset ?? 0
    if (!Number.isFinite(offset) || Math.abs(offset) > 200) return
    const option = build(a, b, at(a, (1 - part) * a.len), at(b, part * b.len + offset), 'manual', 100)
    if (option) yield option
    return
  }
  for (const a of source.portals)
    for (const b of target.portals) {
      if (pinned && (pin.edge !== a.edge || pin.otherEdge !== b.edge)) continue
      const error = Math.abs(a.width - b.width)
      if (error > widthTolerance + eps || a.type !== b.type) continue
      const weak = uncertain.has(a.id) || uncertain.has(b.id)
      const option = build(
        a.wall,
        b.wall,
        a.mid,
        b.mid,
        b.type,
        40 - error * 75 - (weak ? 9 : 0),
        weak || error > 0.065,
      )
      if (option) yield { ...option, a: b.line[0], b: b.line[1] }
    }
  // With independent captures a bare wall or window does not locate a room.
  if (!guess || pinned) return
  for (const a of source.walls) {
    const mid = guess.apply(a.mid)
    for (const b of target.walls) {
      if (Math.abs(delta(a.angle + guess.radians, b.angle + Math.PI)) > Math.PI / 30) continue
      const t = across(b, mid)
      if (t + a.len / 2 < 0 || t - a.len / 2 > b.len) continue
      const projected = at(b, t)
      if (dist(mid, projected) > 0.38) continue
      const option = build(a, b, a.mid, projected, 'wall', 17)
      if (option) yield option
    }
  }
}

const touches = (a, b) => a.x <= b.r + eps && a.r >= b.x - eps && a.y <= b.b + eps && a.b >= b.y - eps

// Retain the already placed opening when two readings refer to the same hole.
// The plan, estimates, doors and CAD exports all reference that single object.
function reconcile(next, placed) {
  const deleted = new Set()
  let evidence = 0,
    review = false
  for (const fixed of placed) {
    if (!touches(next.box, fixed.box)) continue
    if (overlaps(next.room.points, fixed.room.points)) return
    const shared = []
    for (const a of next.walls)
      for (const b of fixed.walls) {
        if (commonLength([a.a, a.b], [b.a, b.b]) > eps) shared.push([a, b])
      }
    if (!shared.length) continue
    for (const [a, b] of shared) {
      const left = next.features.filter((o) => o.wall === a && commonLength(o.line, [b.a, b.b]) > eps)
      const right = fixed.features.filter((o) => o.wall === b && commonLength(o.line, [a.a, a.b]) > eps)
      // Never strand part of a doorway across a T junction.
      if (
        left.some((o) => commonLength(o.line, [b.a, b.b]) < o.width - eps) ||
        right.some((o) => commonLength(o.line, [a.a, a.b]) < o.width - eps)
      )
        return
      if ([...left, ...right].some((o) => o.type === 'window')) review = true
      const before = deleted.size
      for (const x of left)
        for (const y of right) {
          if (commonLength(x.line, y.line) < eps) continue
          if (
            x.type !== y.type ||
            Math.abs(x.width - y.width) > widthTolerance + eps ||
            dist(x.mid, y.mid) > 0.12 + eps
          )
            return
          deleted.add(x.id)
          if (x.type !== 'window') evidence++
        }
      if (deleted.size - before < Math.max(left.length, right.length)) review = true
    }
  }
  const room = { ...next.room, openings: next.room.openings.filter((o) => !deleted.has(o.id)) }
  if (room.points.some((p) => Math.max(Math.abs(p.x), Math.abs(p.y)) > 10000) || roomError(room, []))
    return
  return { room, deleted: deleted.size, evidence, review }
}

function evaluate(source, target, option, placed) {
  const next = describe(transform(source.room, option.frame), source.index, option.frame)
  const result = reconcile(next, placed)
  if (!result) return
  const node = result.deleted ? describe(result.room, source.index, option.frame) : next
  const { frame, score, ...summary } = option
  return {
    node,
    score: score + 13 * result.evidence,
    join: {
      ...summary,
      index: source.index,
      target: target.index,
      roomId: node.room.id,
      otherId: target.room.id,
      duplicates: result.deleted,
      review: option.review || result.review,
    },
  }
}

function sameRoom(a, b) {
  return (
    a.index === b.index &&
    Math.abs(delta(a.frame.radians, b.frame.radians)) < 0.002 &&
    pointsMatch(a.room.points[0], b.room.points[0])
  )
}

function equivalent(a, b) {
  return a.nodes.every((node, i) => (node ? b.nodes[i] && sameRoom(node, b.nodes[i]) : !b.nodes[i]))
}

function bestStates(states) {
  const chosen = []
  states.sort((a, b) => b.score - a.score)
  for (const state of states) {
    if (chosen.every((other) => !equivalent(state, other))) chosen.push(state)
    if (chosen.length === beamWidth) break
  }
  return chosen
}

function extend(state, sources, base, options, budget) {
  const placed = [...base, ...state.nodes.filter(Boolean)]
  const { sharedFrame, pins, uncertain } = options
  const groups = []
  const firstFrame = state.nodes.find(Boolean)?.frame
  for (const source of sources) {
    const i = source.index
    if (state.nodes[i]) continue
    const pin = pins[i]
    const choices = []
    for (const target of placed) {
      const guess = sharedFrame ? (target.frame ?? firstFrame) : null
      for (const option of candidates(source, target, guess, pin, uncertain)) {
        if (++budget.used > 12000)
          throw Error('Too many possible matches. Merge fewer scans at a time.')
        const match = evaluate(source, target, option, placed)
        if (match) choices.push(match)
      }
    }
    if (!choices.length) continue
    choices.sort((a, b) => b.score - a.score)
    const unique = []
    for (const c of choices) {
      if (unique.every((m) => !sameRoom(m.node, c.node))) unique.push(c)
      if (unique.length >= beamWidth) break
    }
    // Place explicit corrections first, then resolve the most constrained room.
    const priority = (pin ? 1000 : 0) + unique[0].score + (unique.length === 1 ? 10 : 0)
    groups.push({ priority, unique })
  }
  groups.sort((a, b) => b.priority - a.priority)
  // Follow alternate insertion orders where a tempting early match may block
  // a room that has only one possible connection.
  const next = []
  for (const group of groups.slice(0, 2))
    for (const choice of group.unique) {
      const { node, score, join } = choice
      const nodes = state.nodes.slice()
      nodes[node.index] = node
      next.push({ nodes, score: state.score + score, joins: [...state.joins, join] })
    }
  return next
}

export function mergeScans(
  scans,
  {
    sharedFrame = false,
    keepOrigin = false,
    anchors = [],
    pins = {},
    includeObjects = true,
    kinds = [],
  } = {},
) {
  if (!Array.isArray(scans) || scans.length < 1 || scans.length > maxScans)
    throw Error('Choose one to twelve room scans for this floor.')
  if (typeof sharedFrame !== 'boolean' || !Array.isArray(anchors))
    throw Error('Invalid capture settings.')
  const reports = scans.map((scan, i) => {
    try {
      return parseLidar(scan, {
        world: sharedFrame,
        align: !sharedFrame,
        includeObjects,
        kind: kinds[i] || 'other',
      })
    } catch (e) {
      throw Error('Room ' + (i + 1) + ' · ' + e.message)
    }
  })
  const sources = reports.map((r, i) => describe(r.room, i))
  const uncertain = new Set(reports.flatMap((r) => [...r.uncertainOpenings]))
  const base = anchors.map((room, i) => describe(room, -1 - i))
  const all = [...base, ...sources]
  if (
    all.reduce((n, r) => n + r.portals.length, 0) > 125 ||
    all.reduce((n, r) => n + r.walls.length, 0) > 750
  )
    throw Error('This floor is too complex for automatic matching. Try fewer scans or a new floor.')
  const nodes = Array(sources.length).fill(null)
  if (!base.length)
    nodes[0] =
      sharedFrame && keepOrigin
        ? describe(sources[0].room, 0, pose(pt(0, 0), pt(0, 0), 0))
        : root(sources[0])
  let states = [{ nodes, score: 0, joins: [] }]
  const budget = { used: 0 }
  for (let i = 0; i < scans.length; i++) {
    const next = states.flatMap((state) =>
      extend(state, sources, base, { sharedFrame, pins, uncertain }, budget),
    )
    if (!next.length) break
    states = bestStates(next)
  }
  const plans = states.map((state) => {
    const unplaced = sources.filter((s) => !state.nodes[s.index]).map((s) => s.index)
    const joins = state.joins.map((join) => {
      const ambiguous = states.some(
        (other) =>
          other !== state &&
          (!sharedFrame || other.score >= state.score - 6) &&
          other.nodes[join.index] &&
          !sameRoom(state.nodes[join.index], other.nodes[join.index]),
      )
      return { ...join, review: join.review || ambiguous, ambiguous }
    })
    return {
      unplaced,
      joins,
      rooms: state.nodes.filter(Boolean).map((s) => s.room),
      needsReview: !!unplaced.length || joins.some((j) => j.review),
    }
  })
  return { ...plans[0], plans, reports }
}
