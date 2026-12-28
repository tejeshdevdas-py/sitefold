import {
  bounds,
  dist,
  edges,
  fitsOpening,
  inside,
  mix,
  projectOn,
  pt,
  uid,
  validPoly,
} from './geometry.js'
import { furniture, item, room, types } from './model.js'
import { readCameraRoom } from './cameraRoom.js'

const confidences = ['high', 'medium', 'low']
const joinTolerance = 0.06
const projectionTolerance = 0.15
const minParallel = Math.cos(Math.PI / 12) // 15° maximum difference from the wall
const openingTypes = ['door', 'window', 'passage']
const range = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
const point = (p) => range(p?.x, -10000, 10000) && range(p?.y, -10000, 10000)
const segment = (s) => point(s?.a) && point(s?.b) && confidences.includes(s.confidence)
const limit = (list, n, label) => {
  if (!Array.isArray(list) || list.length > n)
    throw Error('Expected a list of up to ' + n + ' ' + label + '.')
}

// A valid fallback scan is one cycle. Each measured endpoint must have
// exactly one neighbour on another wall, regardless of wall order or direction.
function wallLoop(walls, warnings) {
  if (walls.length < 3) throw Error('Scan a floor or at least three walls that meet in a closed loop.')
  const ends = walls.flatMap((w) => [w.a, w.b])
  let maxGap = 0
  const mate = ends.map((p, i) => {
    let paired = -1
    for (let j = 0; j < ends.length; j++) {
      if (Math.floor(i / 2) === Math.floor(j / 2)) continue
      const gap = dist(p, ends[j])
      if (gap > joinTolerance + 1e-7) continue
      if (paired !== -1) throw Error('More than two walls meet at a corner. Capture just one room.')
      paired = j
      maxGap = Math.max(maxGap, gap)
    }
    if (paired === -1)
      throw Error('Walls do not close. Rescan the missing corners or include a floor outline.')
    return paired
  })
  const corners = []
  let index = 0
  for (let i = 0; i < walls.length; i++) {
    const next = mate[index]
    corners.push(mix(ends[index], ends[next], 0.5))
    index = next % 2 === 0 ? next + 1 : next - 1
    if (index === 0) break
  }
  if (index !== 0 || corners.length !== walls.length)
    throw Error('The scan contains separate wall loops. Capture one room at a time.')
  if (maxGap > 0.001)
    warnings.push(
      'Nearby wall ends were joined across gaps of up to ' +
        Math.ceil(maxGap * 100 - 1e-7) +
        ' cm. Check the corners.',
    )
  return corners
}

function measuredFloor(raw) {
  limit(raw, 201, 'floor corners')
  const corners = []
  for (const p of raw) {
    if (!point(p))
      throw Error('A floor corner has invalid coordinates. Export the scan again in metres.')
    corners.push(pt(p.x, p.y))
  }
  if (corners.length > 1 && dist(corners.at(-1), corners[0]) < 1e-6) corners.pop()
  return corners
}

// Remove redundant points on a straight wall so a single opening can cross
// a surveyed seam. Never bridge a missing segment or simplify an actual turn.
function outline(input) {
  if (!validPoly(input))
    throw Error('The outline crosses itself, has missing corners or has walls shorter than 10 cm.')
  return input.filter((p, i) => {
    const a = input[(i + input.length - 1) % input.length],
      b = input[(i + 1) % input.length]
    return projectOn(p, a, b).distance > 1e-7
  })
}

// Apply the same rigid transform to every feature. Using the smallest turn to
// horizontal keeps reversing the survey direction from inverting the room.
function localFrame(points, align) {
  let angle = 0,
    longest = 0
  if (align)
    for (const [a, b] of edges(points)) {
      const length = dist(a, b)
      if (length <= longest + 1e-7) continue
      longest = length
      angle = Math.atan2(b.y - a.y, b.x - a.x)
      if (angle > Math.PI / 2) angle -= Math.PI
      if (angle <= -Math.PI / 2) angle += Math.PI
    }
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const rotate = (p) => {
    const x = p.x - points[0].x,
      y = p.y - points[0].y
    return pt(x * cos + y * sin, y * cos - x * sin)
  }
  const box = bounds(points.map(rotate))
  if (Math.max(box.w, box.d) > 200 + 1e-7) throw Error('This room exceeds 200 m. Check the scan units.')
  const position = (p) => {
    const q = rotate(p)
    return pt(q.x - box.x, q.y - box.y)
  }
  const degrees = (angle * 180) / Math.PI
  const heading = (a) => {
    const value = (((a - degrees) % 360) + 360) % 360
    return value > 360 - 1e-7 ? 0 : value
  }
  return { position, heading }
}

function ceiling(walls, warnings) {
  const values = walls
    .map((w) => w.height)
    .filter((h) => range(h, 1.2, 30))
    .sort((a, b) => a - b)
  if (!values.length) {
    warnings.push('No usable wall heights. Check the default ceiling height of 2.7 m.')
    return 2.7
  }
  if (values.length !== walls.length)
    warnings.push('Unlikely wall heights were excluded from the ceiling estimate.')
  const i = Math.floor(values.length / 2)
  const height = values.length % 2 ? values[i] : (values[i - 1] + values[i]) / 2
  if (values.at(-1) - values[0] > 0.25)
    warnings.push('Wall heights vary by more than 25 cm. Check the median ceiling height.')
  return height
}

function opening(raw, position, lines) {
  if (!segment(raw) || !openingTypes.includes(raw.type)) return null
  const a = position(raw.a),
    b = position(raw.b),
    length = dist(a, b)
  if (length < 0.15 - 1e-7) return null
  let best = null,
    nearest = Infinity
  for (const [edge, [p, q]] of lines.entries()) {
    const span = dist(p, q)
    const u = (q.x - p.x) / span,
      v = (q.y - p.y) / span
    const along = (c) => (c.x - p.x) * u + (c.y - p.y) * v
    const offset = (c) => Math.abs((c.x - p.x) * v - (c.y - p.y) * u)
    const start = along(a),
      end = along(b)
    if (Math.min(start, end) < -1e-7 || Math.max(start, end) > span + 1e-7) continue
    const width = Math.abs(start - end)
    // Reject oblique objects, large displacements and openings across a corner.
    if (width < 0.15 - 1e-7 || width < length * minParallel) continue
    const distance = Math.max(offset(a), offset(b))
    if (distance > projectionTolerance + 1e-7 || distance >= nearest) continue
    nearest = distance
    best = {
      type: raw.type,
      edge,
      t: (start + end) / (2 * span),
      width: Math.max(0.15, width),
      flip: false,
    }
  }
  return best && { ...best, id: uid() }
}

// In the object's local coordinates the footprint is an axis-aligned box.
// Any room boundary through its interior rules it out, including narrow notches
// that a centre-and-corners test would miss. Flush wall contact is allowed.
export function fitsObject(object, points) {
  if (!inside(object, points)) return false
  const angle = (object.angle * Math.PI) / 180
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  const halfW = object.w / 2 - 1e-6,
    halfD = object.d / 2 - 1e-6
  const local = points.map((p) => {
    const x = p.x - object.x,
      y = p.y - object.y
    return pt(x * cos + y * sin, y * cos - x * sin)
  })
  for (const [a, b] of edges(local)) {
    let enter = 0,
      exit = 1
    for (const [start, end, half] of [
      [a.x, b.x, halfW],
      [a.y, b.y, halfD],
    ]) {
      const delta = end - start
      if (Math.abs(delta) < 1e-9) {
        if (Math.abs(start) >= half) {
          exit = -1
          break
        }
        continue
      }
      const t1 = (-half - start) / delta,
        t2 = (half - start) / delta
      enter = Math.max(enter, Math.min(t1, t2))
      exit = Math.min(exit, Math.max(t1, t2))
    }
    if (enter < exit) return false
  }
  return true
}

export function parseLidar(value, options = {}) {
  if (value?.format !== 'sitefold-lidar' || value.version !== 1)
    throw Error('Choose a Sitefold room scan exported in version 1 format.')
  if (value.units !== 'm') throw Error('Room scans must use metres.')
  if (typeof value.name !== 'string' || value.name.length > 1024) throw Error('Check the scan name.')
  const { floors, walls, openings, objects } = value
  if (!Array.isArray(floors)) throw Error('The scan is missing its list of floor outlines.')
  if (floors.length > 1)
    throw Error('Import one room at a time. Multiple floor outlines are not supported.')
  limit(walls, 200, 'walls')
  limit(openings, 300, 'openings')
  limit(objects, 500, 'objects')
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw Error('Check the room import options.')
  const {
    align = true,
    includeObjects = true,
    includeOpenings = true,
    kind = 'other',
    name = '',
  } = options
  if (typeof kind !== 'string' || !Object.hasOwn(types, kind))
    throw Error('Choose an available room type.')
  if (
    typeof name !== 'string' ||
    name.length > 1024 ||
    ![align, includeObjects, includeOpenings].every((v) => typeof v === 'boolean')
  )
    throw Error('Check the room import options.')

  const source = floors.length ? 'floor' : 'walls'
  const warnings = []
  const usable = walls.filter((w) => segment(w) && range(dist(w.a, w.b), 0.1 - 1e-7, 200))
  if (usable.length !== walls.length) {
    if (source === 'walls')
      throw Error('A wall is incomplete or too short. Rescan the room including its floor.')
    warnings.push('Invalid wall measurements were ignored in favour of the measured floor.')
  }
  const corners = outline(source === 'floor' ? measuredFloor(floors[0]) : wallLoop(usable, warnings))
  const box = bounds(corners)
  if (options.world === true && Math.max(box.w, box.d) > 200)
    throw Error('This room exceeds 200 m. Check the scan units.')
  // Multi-room captures need the shared world origin until all rooms are placed.
  const { position, heading } =
    options.world === true
      ? { position: (p) => pt(p.x, p.y), heading: (a) => ((a % 360) + 360) % 360 }
      : localFrame(corners, align)
  const title = (name.trim() || value.name.trim() || types[kind][0]).slice(0, 160)
  const result = room(kind, corners.map(position), title)
  if (!validPoly(result.points))
    throw Error('The measured floor does not form a usable room. Check the corners.')
  let referenceEdge
  if (value.camera != null) {
    const camera = readCameraRoom(value.camera)
    if (camera.scaled && !camera.scaleMarker) {
      const wall = walls[camera.referenceWall]
      if (!segment(wall) || Math.abs(dist(wall.a, wall.b) - camera.referenceLength) > 0.005)
        throw Error(
          'The reference length does not match the scanned wall. Check the scale in the scanner.',
        )
      // Winding normalization may reverse the edge order. Highlight only an
      // exact match, never a longer wall joined across a redundant corner.
      const a = position(wall.a),
        b = position(wall.b)
      referenceEdge = edges(result.points).findIndex(
        ([p, q]) =>
          (dist(p, a) < 1e-5 && dist(q, b) < 1e-5) || (dist(p, b) < 1e-5 && dist(q, a) < 1e-5),
      )
    }
    if (camera.heightMeasured && !usable.some((wall) => range(wall.height, 1.2, 30)))
      throw Error('The camera scan is missing a usable ceiling height.')
    if (!camera.heightMeasured)
      warnings.push('Ceiling height was unavailable. Check the default height in room settings.')
    result.camera = camera
  }
  if (!result.camera || result.camera.heightMeasured) result.height = ceiling(usable, warnings)
  // Structural stair footprints still connect levels in an unfurnished import.
  const fixtures = includeObjects ? objects : objects.filter((o) => o?.type === 'stairs')
  const scanned = [...usable, ...fixtures, ...(includeOpenings ? openings : [])]
  const lowConfidence = scanned.filter((s) => s?.confidence === 'low').length
  const markers = []
  const uncertainOpenings = new Set()
  for (const w of usable) {
    if (w.confidence === 'low') markers.push({ ...position(mix(w.a, w.b, 0.5)), label: 'Wall' })
  }
  if (lowConfidence)
    warnings.push(
      'Review ' + lowConfidence + ' low-confidence detection' + (lowConfidence === 1 ? '' : 's') + '.',
    )

  if (includeOpenings) {
    const lines = edges(result.points)
    // Prefer the more reliable measurement when two candidates overlap.
    const ranked = [...openings].sort(
      (a, b) => confidences.indexOf(a?.confidence) - confidences.indexOf(b?.confidence),
    )
    for (const raw of ranked) {
      const o = opening(raw, position, lines)
      if (o && fitsOpening(result, o, [result])) {
        result.openings.push(o)
        if (raw.confidence === 'low') uncertainOpenings.add(o.id)
        if (raw.confidence === 'low')
          markers.push({ ...position(mix(raw.a, raw.b, 0.5)), label: raw.type })
      }
    }
    const skipped = openings.length - result.openings.length
    if (skipped)
      warnings.push(
        'Skipped ' +
          skipped +
          ' unsupported, overlapping or misplaced opening' +
          (skipped === 1 ? '' : 's') +
          '.',
      )
  }
  if (fixtures.length) {
    let unknown = 0,
      misplaced = 0
    for (const o of fixtures) {
      if (typeof o?.type !== 'string' || !Object.hasOwn(furniture, o.type)) {
        unknown++
        continue
      }
      if (
        !point(o) ||
        !confidences.includes(o.confidence) ||
        !range(o.w, 0.05, 30) ||
        !range(o.d, 0.05, 30) ||
        !range(o.angle, -10000, 10000)
      ) {
        misplaced++
        continue
      }
      const { x, y } = position(o)
      // The captured box supplies a stair axis, but no reliable ascent direction.
      const swap = o.type === 'stairs' && o.d > o.w
      const fixture = swap
        ? item(o.type, x, y, heading(o.angle + 90), o.d, o.w)
        : item(o.type, x, y, heading(o.angle), o.w, o.d)
      if (o.type === 'stairs') fixture.stairUncertain = true
      if (fitsObject(fixture, result.points)) {
        result.items.push(fixture)
        if (o.confidence === 'low') markers.push({ x, y, label: furniture[o.type][0] })
      } else misplaced++
    }
    if (result.items.some((a) => a.type === 'stairs'))
      warnings.push('Select each staircase on the plan and check that its arrow points upstairs.')
    if (unknown)
      warnings.push('Skipped ' + unknown + ' unrecognized object' + (unknown === 1 ? '' : 's') + '.')
    if (misplaced)
      warnings.push(
        'Skipped ' +
          misplaced +
          ' object' +
          (misplaced === 1 ? '' : 's') +
          ' with invalid dimensions, position or orientation.',
      )
  }
  return { room: result, warnings, source, lowConfidence, markers, uncertainOpenings, referenceEdge }
}
