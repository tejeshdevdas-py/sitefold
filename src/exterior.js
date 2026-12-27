import { clamp, dist, edges, openingLine } from './geometry.js'
import { readSurveyMesh } from './surveyMesh.js'

export const sides = ['front', 'right', 'back', 'left']
export const sideTitle = (s) => s[0].toUpperCase() + s.slice(1)
export const normalizeAngle = (n) => ((((n + 180) % 360) + 360) % 360) - 180
export const axisWidth = (frame, side) => (side === 'front' || side === 'back' ? frame.w : frame.d)
export const sideAspect = (frame, side) => axisWidth(frame, side) / frame.height
const rad = Math.PI / 180
function toLocal(angle) {
  const c = Math.cos(rad * angle),
    s = Math.sin(rad * angle)
  return ({ x, y }) => ({ x: c * x + s * y, y: c * y - s * x })
}

// Physical elevations follow the same empty-floor and headroom convention
// as buildingModel. Local +Y is the front. Looking in, +X is on the right.
export function exteriorFrame(floors, angle = 0) {
  const project = toLocal(angle)
  let x = Infinity,
    y = Infinity,
    x2 = -Infinity,
    y2 = -Infinity,
    height = 0,
    base = 0
  for (const floor of floors) {
    let h = 0
    for (const r of floor.rooms) {
      h = Math.max(h, r.height)
      for (const p of r.points) {
        const q = project(p)
        x = Math.min(x, q.x)
        y = Math.min(y, q.y)
        x2 = Math.max(x2, q.x)
        y2 = Math.max(y2, q.y)
      }
    }
    base += h || 2.7
    if (h) height = base
  }
  return height ? { x, y, w: x2 - x, d: y2 - y, height } : { x: 0, y: 0, w: 0, d: 0, height: 0 }
}

// Average wall bearings modulo quarter turns so opposing sides reinforce one
// another. Break the quadrant ambiguity with the outermost entrance doors.
export function facadeBearing(floors) {
  const floor = floors.find((f) => f.rooms.length)
  if (!floor) return 0
  let c = 0,
    s = 0
  for (const room of floor.rooms)
    for (const [a, b] of edges(room.points)) {
      const theta = 4 * Math.atan2(b.y - a.y, b.x - a.x)
      const length = dist(a, b)
      c += Math.cos(theta) * length
      s += Math.sin(theta) * length
    }
  const angle = Math.atan2(s, c) / (4 * rad)
  const local = toLocal(angle)
  const f = exteriorFrame([floor], angle)
  const scores = [0, 0, 0, 0]
  for (const r of floor.rooms)
    for (const o of r.openings) {
      if (o.type !== 'door') continue
      const ends = openingLine(r, o).map(local)
      const distances = ends.map((p) => [p.y - f.y - f.d, p.x - f.x - f.w, p.y - f.y, p.x - f.x])
      for (let i = 0; i < 4; i++)
        if (distances.every((d) => Math.abs(d[i]) < 0.16)) scores[i] += o.width
    }
  return normalizeAngle(angle - 90 * scores.indexOf(Math.max(...scores)))
}

const median = (values) => {
  const sorted = values.slice().sort((a, b) => a - b)
  const i = sorted.length >> 1
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) * 0.5
}
export function fitRoof(frame, measurements) {
  const data = sides.flatMap((side) => {
    const m = measurements[side]
    if (!m || ![m.rise, m.span].every(Number.isFinite)) return []
    return [{ ...m, side, axis: ['front', 'back'].includes(side) ? 'x' : 'y' }]
  })
  const warning = []
  const peaked = data.filter((m) => m.rise > 0.025)
  const ends = peaked.filter((m) => m.span <= 0.1)
  const slopes = peaked.filter((m) => m.span > 0.1)
  const longest = frame.w >= frame.d ? 'x' : 'y'
  const other = (axis) => (axis === 'x' ? 'y' : 'x')
  const widest = slopes.slice().sort((a, b) => b.span - a.span)[0]
  const axis = widest?.axis ?? (ends.length ? other(ends[0].axis) : longest)
  const faces = slopes.filter((m) => m.axis === axis)
  const span = faces.length ? median(faces.map((m) => m.span)) : 1
  const type = !peaked.length
    ? 'flat'
    : (span < 0.74 && faces.length) || slopes.length > faces.length
      ? 'hip'
      : 'gable'
  const direct = ends.filter((m) => m.axis !== axis)
  // Gable walls are in the calibrated wall plane. A ridge set further back
  // from the camera only gives an apparent height, sensitive to perspective.
  const heights = (direct.length ? direct : peaked).map((m) => m.rise * frame.height)
  const rawRise = heights.length ? median(heights) : 0
  const rise =
    type === 'flat'
      ? 0
      : clamp(rawRise, 0.08, Math.min(50, Math.max(0.15, axis === 'x' ? frame.d : frame.w)))
  if (data.length === 1) warning.push('Only one elevation. Check the hidden roof edges.')
  if (ends.length > direct.length || (peaked.length < data.length && peaked.length))
    warning.push('The roof outlines disagree. Check the ridge and eaves.')
  if (
    (heights.length > 1 && Math.max(...heights) - Math.min(...heights) > 0.18 * rawRise) ||
    Math.abs(rawRise - rise) > 0.01
  )
    warning.push('Check roof height against a site measurement.')
  if (type !== 'flat' && (!direct.length || type === 'hip'))
    warning.push('Roof height is approximate because the ridge may sit behind the wall.')
  return {
    roof: {
      type,
      axis,
      rise: +rise.toFixed(3),
      overhang: 0.18,
      hip: type === 'hip' ? clamp((1 - span) * 0.5, 0.04, 0.5) : 0.23,
    },
    warning,
  }
}

function finite(n, min, max) {
  if (!Number.isFinite(n) || n < min || n > max) throw Error('Invalid exterior measurement.')
  return n
}

// Re-read only bounded local JPEG images. Reference photos, external URLs,
// arbitrary file headers and evaluation state never belong in the 3D model.
export function validateJpeg(src, limit = 2048) {
  if (
    typeof src !== 'string' ||
    src.length > (limit === 4096 ? 18000000 : 4500000) ||
    !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(src)
  )
    throw Error('Select local exterior photos under the size limit.')
  // The app writes re-encoded JPEGs. Reject huge dimensions before a
  // compressed image can allocate a texture in either viewer or exporter.
  const header = atob(src.slice(23, 23 + 16384))
  for (let p = 2; p + 9 < header.length;) {
    if (header.charCodeAt(p) !== 255) break
    const tag = header.charCodeAt(p + 1)
    const word = (n) => header.charCodeAt(n) * 256 + header.charCodeAt(n + 1)
    if (tag >= 192 && tag <= 194) {
      finite(word(p + 5), 1, limit)
      finite(word(p + 7), 1, limit)
      return src
    }
    if (word(p + 2) < 2 || tag === 218) break
    p += 2 + word(p + 2)
  }
  throw Error('Invalid exterior texture.')
}
export function readExterior(value) {
  if (value?.version === 2) return readSurveyMesh(value, validateJpeg)
  const { version, angle, faces, roof } = value
  if (
    version !== 1 ||
    !faces ||
    !roof ||
    !['flat', 'gable', 'hip'].includes(roof.type) ||
    !['x', 'y'].includes(roof.axis)
  )
    throw Error('Unsupported building exterior.')
  let total = 0
  function texture(src) {
    const data = validateJpeg(src)
    if ((total += data.length) > 28000000) throw Error('Use smaller exterior photos.')
    return data
  }
  const result = {
    version: 1,
    angle: finite(angle, -180, 180),
    faces: {},
    roof: {
      type: roof.type,
      axis: roof.axis,
      rise: finite(roof.rise, roof.type === 'flat' ? 0 : 0.05, 50),
      overhang: finite(roof.overhang, 0, 2),
      hip: finite(roof.hip, 0, 0.5),
      ...(roof.src ? { src: texture(roof.src) } : {}),
    },
  }
  for (const side of sides) {
    const f = faces[side]
    if (!f) continue
    const face = { src: texture(f.src) }
    if (f.slope) face.slope = texture(f.slope)
    if (f.gable) face.gable = texture(f.gable)
    if (f.measure)
      face.measure = { rise: finite(f.measure.rise, 0, 10), span: finite(f.measure.span, 0, 10) }
    result.faces[side] = face
  }
  if (!Object.keys(result.faces).length) throw Error('No facade images.')
  if (result.roof.type === 'flat') result.roof.rise = 0
  return result
}

export function withoutTextures(exterior) {
  if (!exterior) return null
  if (exterior.version === 2) return { ...exterior, atlas: null }
  const { src, ...roof } = exterior.roof
  return { ...exterior, faces: {}, roof }
}
