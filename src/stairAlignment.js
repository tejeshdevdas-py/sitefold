import { dist, inside } from './geometry.js'

const radians = Math.PI / 180
const maxStairs = 12
const maxOffset = 0.2
const maxAngle = 7
const eps = 1e-8
const wrap = (t) => ((t % 360) + 360) % 360
const delta = (t) => wrap(t + 180) - 180
const clean = (x) => (Math.abs(x) < 1e-11 ? 0 : x)
const trig = (turn) => [clean(Math.cos(turn * radians)), clean(Math.sin(turn * radians))]

// All coordinates are in metres. Rotate clockwise around (0,0) in plan
// coordinates, then translate. Never reflect or resize a measured room.
export function transformFloor(floor, { turn = 0, dx = 0, dy = 0 }) {
  if (!turn && !dx && !dy) return floor
  const [c, s] = trig(turn)
  function move(p) {
    const x = c * p.x - s * p.y + dx
    const y = s * p.x + c * p.y + dy
    if (!(Math.abs(x) <= 10000 && Math.abs(y) <= 10000)) throw new RangeError('Outside project bounds')
    return { ...p, x, y }
  }
  const rotate = (p) => (turn ? { ...move(p), angle: wrap((p.angle ?? 0) + turn) } : move(p))
  return {
    ...floor,
    rooms: floor.rooms.map((r) => ({
      ...r,
      points: r.points.map(move),
      items: r.items.map(rotate),
      notes: r.notes.map(move),
      ...(r.label ? { label: move(r.label) } : {}),
    })),
    dimensions: floor.dimensions.map((l) => ({ ...l, a: move(l.a), b: move(l.b) })),
    ...(floor.underlay ? { underlay: rotate(floor.underlay) } : {}),
    ...(floor.baseline ? { baseline: transformFloor(floor.baseline, { turn, dx, dy }) } : {}),
    ...(floor.surveys
      ? { surveys: floor.surveys.map((visit) => transformFloor(visit, { turn, dx, dy })) }
      : {}),
  }
}

function stairs(floor, role) {
  const result = []
  for (const r of floor.rooms)
    for (const a of r.items) {
      if (a.type !== 'stairs' || ![role, 'both'].includes(a.stairRole ?? 'both')) continue
      if (
        ![a.angle, a.w, a.d, a.x, a.y].every(Number.isFinite) ||
        a.w <= 0 ||
        a.d <= 0 ||
        !inside(a, r.points)
      )
        continue
      result.push(a)
      if (result.length > maxStairs) return result
    }
  return result
}

// A marker on each side describes the same physical flight. Allow modest
// differences from two scans, with tighter tolerances across its width.
function links(lower, upper) {
  const result = []
  for (const a of lower)
    for (const b of upper) {
      const run = Math.abs(a.w - b.w) / Math.max(0.22, 0.12 * Math.min(a.w, b.w))
      const width = Math.abs(a.d - b.d) / Math.max(0.12, 0.12 * Math.min(a.d, b.d))
      if (Math.max(run, width) > 1 + eps) continue
      result.push({
        a,
        b,
        turn: delta(a.angle - b.angle),
        size: (run + width) / 2,
        uncertain: !!(a.stairUncertain || b.stairUncertain),
      })
    }
  return result
}

function position(a, b, turn) {
  turn = clean(delta(turn))
  const [c, s] = trig(turn)
  return { turn, dx: clean(a.x - (c * b.x - s * b.y)), dy: clean(a.y - (s * b.x + c * b.y)) }
}

// Find disjoint matches for a candidate. Prefer nearby pairs and allow
// reassignment if the first choice would leave another staircase unmatched.
function matching(pool, { turn, dx, dy }) {
  const [c, s] = trig(turn)
  const byLower = new Map()
  for (const link of pool) {
    const { a, b } = link
    const x = c * b.x - s * b.y + dx - a.x
    const y = s * b.x + c * b.y + dy - a.y
    const distance2 = x * x + y * y
    if (distance2 > (maxOffset + eps) ** 2) continue
    const offset = Math.sqrt(distance2)
    const diff = Math.abs(delta(link.turn - turn))
    const error = Math.min(diff, 180 - diff)
    if (error > maxAngle + eps) continue
    const reversed = diff > 90
    const cost =
      offset / maxOffset + error / maxAngle + link.size + (reversed && !link.uncertain ? 1 : 0)
    if (!byLower.has(a)) byLower.set(a, [])
    byLower.get(a).push({ link, offset, error, reversed, cost })
  }
  for (const choices of byLower.values()) choices.sort((a, b) => a.cost - b.cost)
  const selected = new Map()
  function assign(a, seen) {
    for (const choice of byLower.get(a)) {
      const b = choice.link.b
      if (seen.has(b)) continue
      seen.add(b)
      const other = selected.get(b)
      if (!other || assign(other.link.a, seen)) {
        selected.set(b, choice)
        return true
      }
    }
    return false
  }
  // Strongest single match claims a contested marker first.
  const order = [...byLower.keys()].sort((a, b) => byLower.get(a)[0].cost - byLower.get(b)[0].cost)
  for (const a of order) assign(a, new Set())
  return [...selected.values()].sort((x, y) => pool.indexOf(x.link) - pool.indexOf(y.link))
}
const pair = ({ link: { a, b } }) => ({ lowerItemId: a.id, upperItemId: b.id })

// Rendering uses the actual positions after editing, undo, or project import.
// A reversed arrow still identifies the same opening in the floor slab.
export function alignedStairs(lower, upper) {
  const a = stairs(lower, 'up'),
    b = stairs(upper, 'down')
  if (a.length > maxStairs || b.length > maxStairs) return []
  return matching(links(a, b), { turn: 0, dx: 0, dy: 0 }).map(pair)
}

function mean(points) {
  let x = 0,
    y = 0
  for (const p of points) {
    x += p.x
    y += p.y
  }
  return { x: x / points.length, y: y / points.length }
}

// Least-squares rigid rotation of the measured centres. Long baselines
// give more reliable bearings than the short edge of a scanned staircase.
function fit(pairs) {
  const l = mean(pairs.map((p) => p.a)),
    u = mean(pairs.map((p) => p.b))
  let cross = 0,
    dot = 0
  for (const { a, b } of pairs) {
    cross += (b.x - u.x) * (a.y - l.y) - (b.y - u.y) * (a.x - l.x)
    dot += (b.x - u.x) * (a.x - l.x) + (b.y - u.y) * (a.y - l.y)
  }
  return position(l, u, Math.atan2(cross, dot) / radians)
}

// Compare the extent of both outlines in twelve directions tied to the
// lower floor. The result is independent of the building's compass bearing.
// Complexity is capped on detailed drawings. Missing evidence cannot resolve a tie.
function outlineScore(lower, upper, angle) {
  const a = lower.rooms.flatMap((r) => r.points),
    b = upper.rooms.flatMap((r) => r.points)
  if (a.length + b.length > 2400) return () => 0
  function range(points, c, s, offset = 0) {
    let lo = Infinity,
      hi = -Infinity
    for (const p of points) {
      const v = c * p.x + s * p.y + offset
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    return [lo, hi]
  }
  const samples = Array.from({ length: 12 }, (_, i) => {
    const [c, s] = trig(angle + 15 * i)
    const [lo, hi] = range(a, c, s)
    return { c, s, lo, hi }
  })
  return ({ turn, dx, dy }) => {
    const [x, y] = trig(turn)
    let sum = 0
    for (const { c, s, lo, hi } of samples) {
      const [left, right] = range(b, c * x + s * y, s * x - c * y, c * dx + s * dy)
      sum +=
        Math.max(0, Math.min(right, hi) - Math.max(left, lo)) /
        (Math.max(right, hi) - Math.min(left, lo))
    }
    return sum / samples.length
  }
}

function candidates(lower, upper, pool) {
  const outline = outlineScore(lower, upper, pool[0].a.angle)
  const options = new Map()
  function assess(pose, refine = true) {
    const matches = matching(pool, pose)
    if (!matches.length) return
    const first = matches[0]
    const key = matches
      .map(({ link: { a, b }, reversed }) => a.id + '/' + b.id + (reversed ? '-' : '+'))
      .join('|')
    const residual = Math.max(...matches.map((p) => p.offset))
    const conflicts = matches.some((p) => p.reversed && !p.link.uncertain)
    const penalty = matches.reduce((n, p) => n + p.cost, 0) / matches.length
    const previous = options.get(key)
    if (previous && previous.penalty <= penalty + eps) return
    const outlineFit = outline(pose)
    // Rank independent flights first. A coincident silhouette alone cannot
    // override two arrows for which the user has specified the direction.
    const score = 100 * matches.length + 10 * outlineFit - 3 * penalty - (conflicts ? 12 : 0)
    const option = {
      ...pose,
      ...pair(first),
      key,
      pairs: matches.map(pair),
      reversed: first.reversed,
      uncertain: matches.some((p) => p.link.uncertain),
      score,
      outlineFit,
      residual,
      conflicts,
      penalty,
    }
    options.set(key, option)
    if (refine && matches.length > 1) assess(fit(matches.map((p) => p.link)), false)
  }

  for (const link of pool) {
    assess(position(link.a, link.b, link.turn))
    assess(position(link.a, link.b, link.turn + 180))
  }
  // Two distant matching shafts can agree in location even when one
  // measured axis is a few degrees off. Seed with their centres as well.
  for (let i = 0; i < pool.length; i++)
    for (let j = 0; j < i; j++) {
      const p = pool[i],
        q = pool[j]
      if (p.a === q.a || p.b === q.b) continue
      const span = dist(p.a, q.a)
      if (span < 0.6 || Math.abs(span - dist(p.b, q.b)) > 2 * maxOffset + eps) continue
      const pose = fit([p, q])
      if ([p, q].every((link) => Math.abs(delta(2 * (pose.turn - link.turn))) <= 2 * maxAngle + eps))
        assess(pose)
    }
  // Keep the suggested direction stable for a symmetric flight when
  // rotations on a lower level introduce round-off in the outline score.
  return [...options.values()].sort((a, b) => Math.round(b.score / eps) - Math.round(a.score / eps))
}

function matchStep(lower, upper, choice) {
  const step = {
    lowerId: lower.id,
    upperId: upper.id,
    options: [],
    selected: null,
    ambiguous: false,
    confirmed: false,
  }
  const blocked = (reason) => ({ ...step, reason })
  if (!lower.rooms.length || !upper.rooms.length)
    return blocked('Add rooms to both floors before matching stairs.')
  const a = stairs(lower, 'up'),
    b = stairs(upper, 'down')
  if (!a.length) return blocked('Mark a staircase leading up on ' + lower.name + '.')
  if (!b.length) return blocked('Mark the same staircase arriving on ' + upper.name + '.')
  if (a.length > maxStairs || b.length > maxStairs)
    return blocked('Use up to twelve staircase markers per direction on each floor.')
  const pool = links(a, b)
  if (!pool.length)
    return blocked('Check the run and width of the stairs. No flights have matching dimensions.')
  const options = candidates(lower, upper, pool)
  const [best, other] = options
  const picked = options.find((p) => p.key === choice)
  const selected = picked ?? best
  let reason
  if (choice != null && !picked) reason = 'The matching stairs changed. Choose a placement again.'
  else if (best.conflicts) reason = 'A matched stair arrow faces the opposite way. Check the direction.'
  else if (other && best.score - other.score < 1.5)
    reason = 'Several stair placements fit. Check the outlines and choose one.'
  else if (best.uncertain && best.pairs.length === 1 && best.outlineFit < 0.55)
    reason = 'The scan does not establish the stair direction. Check both orientations.'
  else if (best.pairs.length < Math.min(a.length, b.length))
    reason = 'Some stairs do not line up. Check the proposed matches.'
  else if (
    options.some(
      (p) =>
        p.conflicts && p.pairs.length === best.pairs.length && p.outlineFit > best.outlineFit + 0.3,
    )
  )
    reason = 'The stair arrows and floor outlines suggest different orientations.'
  return { ...step, options, selected, ambiguous: !!reason, confirmed: !!picked, reason }
}

// Each step uses its registered lower floor. Keys are local to marker pairs,
// so choosing another pose below carries all later choices along with it.
export function alignStoreys(floors, choices = {}) {
  const result = floors.slice()
  const steps = []
  for (let i = 1; i < floors.length; i++) {
    const upper = floors[i]
    const choice = Object.hasOwn(choices, upper.id) ? choices[upper.id] : undefined
    const step = matchStep(result[i - 1], upper, choice)
    if (step.selected) {
      try {
        result[i] = transformFloor(upper, step.selected)
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        step.reason = 'This placement falls outside the project bounds. Choose another match.'
        step.selected = null
      }
    }
    steps.push(step)
  }
  const ready = steps.length > 0 && steps.every((s) => s.selected && (!s.ambiguous || s.confirmed))
  return { floors: result, steps, ready }
}
