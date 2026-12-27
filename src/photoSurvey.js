import { clamp, pt } from './geometry.js'
import { paperMap, resamplePaper } from './photoGeometry.js'
import { findFacade } from './elevationDetection.js'

const unit = (v) => clamp(v, 0, 1)
const inFrame = (p) =>
  p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x <= 1 && p.y <= 1

function checkImage(image) {
  const { width, height, data } = image ?? {}
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    !ArrayBuffer.isView(data) ||
    data.length !== width * height * 4
  )
    throw Error('Expected an RGBA photograph.')
}

// Map wall coordinates (u,v) to the photo, with v=0 at the eaves and v=1
// at the base. Extrapolation above the eaves estimates the projected rise.
function map(points) {
  const scale = 2048
  const m = paperMap(points.map((p) => pt(p.x * scale, p.y * scale)))
  return m?.map((value, i) => (i < 6 ? value / scale : value))
}

function project([a, b, c, d, e, f, g, h], x, y) {
  const k = 1 + g * x + h * y
  return pt((a * x + b * y + c) / k, (d * x + e * y + f) / k)
}

function unproject([a, b, c, d, e, f, g, h], { x, y }) {
  const A = a - g * x,
    B = b - h * x,
    D = d - g * y,
    E = e - h * y
  const det = A * E - B * D
  return pt(((x - c) * E - B * (y - f)) / det, (A * (y - f) - D * (x - c)) / det)
}

function frame({ quad: q, ridge: r } = {}) {
  if (
    !Array.isArray(q) ||
    !Array.isArray(r) ||
    q.length !== 4 ||
    r.length !== 2 ||
    ![...q, ...r].every(inFrame)
  )
    return null
  const [a, b, c, d] = q
  if (Math.min(b.x - a.x, c.x - d.x, d.y - a.y, c.y - b.y) < 0.03 || r[1].x < r[0].x) return null
  const m = map(q)
  if (!m) return null
  const [left, right] = r.map((p) => unproject(m, p))
  for (const p of [left, right]) {
    if (!(p.x >= -0.2 && p.x <= 1.2 && p.y >= -3 && p.y <= 0.01 && 1 + m[6] * p.x + m[7] * p.y > 0.08))
      return null
  }
  if (left.x > right.x + 1e-6) return null
  return { m, left, right }
}

export const validElevation = (elevation) => !!elevation && !!frame(elevation)

export function measureElevation(elevation) {
  const f = frame(elevation)
  if (!f) throw Error('Check the wall corners and roof markers.')
  const { left, right } = f
  return {
    rise: Math.max(0, -(left.y + right.y) / 2),
    span: Math.max(0, right.x - left.x),
    center: (left.x + right.x) / 2,
  }
}

// A rectified skyline has two rakes and a level ridge. Coincident knots give
// a gable, and a full-span ridge gives the long side of a pitched roof. Trim
// strong outliers (trees and chimneys) and allow a small roof overhang.
function silhouette(quad, sky) {
  const m = map(quad)
  const samples = []
  for (const p of sky) {
    const { x, y } = unproject(m, p)
    if (x >= 0 && x <= 1 && y < 0.12 && y > -2.5) samples.push({ x, rise: -y })
  }
  const span = (quad[1].x - quad[0].x) * sky.length
  const coverage = unit(samples.length / span)
  const flat = { ridge: quad.slice(0, 2), quality: 0 }
  if (samples.length < 10 || coverage < 0.42) return flat
  const heights = samples.map((p) => p.rise).sort((a, b) => a - b)
  const high = heights[Math.floor(heights.length * 0.91)]
  const eaves = heights.filter((y) => Math.abs(y) < 0.045).length / heights.length
  if (high < 0.045 || eaves > 0.72) return { ...flat, quality: coverage * eaves }
  const trim = Math.max(0.055, 0.22 * high)
  const subset = samples.filter((_, i) => i % Math.ceil(samples.length / 96) === 0)
  const weights = new Float64Array(subset.length)
  let best
  function evaluate(l, r, overhang) {
    if (l < 0 || l > r || r > 1 || (r - l < 0.1 && r !== l)) return
    let num = 0,
      den = 0
    for (let i = 0; i < subset.length; i++) {
      const { x, rise } = subset[i]
      const w =
        x < l ? (x + overhang) / (l + overhang) : x > r ? (1 + overhang - x) / (1 + overhang - r) : 1
      weights[i] = w
      num += w * clamp(rise, 0, high * 1.25)
      den += w * w
    }
    let h = num / den
    num = 0
    den = 0
    for (let i = 0; i < subset.length; i++) {
      const w = weights[i]
      if (Math.abs(subset[i].rise - h * w) > trim) continue
      num += w * subset[i].rise
      den += w * w
    }
    if (!den) return
    h = num / den
    if (h <= 0.025 || h > 2.5) return
    let err = 0
    for (let i = 0; i < subset.length; i++) {
      const dy = Math.abs(subset[i].rise - h * weights[i])
      err += Math.min(1, (dy * dy) / (trim * trim))
    }
    const loss = err / subset.length + (l === r ? 0 : 0.008)
    if (!best || best.loss > loss) best = { l, r, h, loss, overhang }
  }
  for (const overhang of [0, 0.04, 0.08]) {
    for (let i = 0; i <= 20; i++) for (let j = i; j <= 20; j++) evaluate(i / 20, j / 20, overhang)
  }
  if (!best || best.loss > 0.44) return flat
  const { l, r, overhang } = best
  for (let i = -5; i <= 5; i++)
    for (let j = -5; j <= 5; j++) evaluate(l + i / 200, r + j / 200, overhang)
  const ridge = [best.l, best.r].map((x) => {
    const p = project(m, x, -best.h)
    return pt(unit(p.x), unit(p.y))
  })
  return validElevation({ quad, ridge }) ? { ridge, quality: coverage * (1 - best.loss) } : flat
}

function fallback(width, height, aspect) {
  const ratio = ((aspect || 1.7) * height) / width
  const w = Math.min(0.78, Math.max(0.3, ratio * 0.52))
  const h = clamp(w / ratio, 0.25, 0.58)
  const x = (1 - w) / 2,
    y = 0.82 - h
  const quad = [pt(x, y), pt(1 - x, y), pt(1 - x, 0.82), pt(x, 0.82)]
  return { quad, ridge: quad.slice(0, 2), confidence: 0 }
}

export function detectElevation(image, { aspect } = {}) {
  checkImage(image)
  if (!(Number.isFinite(aspect) && aspect > 0)) aspect = undefined
  const { width, height } = image
  const match = Math.min(width, height) >= 36 ? findFacade(image, aspect) : null
  if (!match || !validElevation({ quad: match.quad, ridge: match.quad.slice(0, 2) }))
    return fallback(width, height, aspect)
  const { quad, sky } = match
  const { ridge, quality } = silhouette(quad, sky)
  return { quad, ridge, confidence: unit(match.confidence * (0.45 + 0.55 * quality)) }
}

function target(w, h, maxSize) {
  const scale = Math.min(1, maxSize / Math.max(w, h))
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale))
  return { width, height, data: new Uint8ClampedArray(width * height * 4) }
}

function sample(image, out, m) {
  const pixelMap = m.map((v, i) => (i < 6 ? v * (i < 3 ? image.width : image.height) : v))
  resamplePaper(image, out, pixelMap)
  return out
}

export function rectifyElevation(image, elevation, { maxSize = 1536, aspect } = {}) {
  checkImage(image)
  const { rise, span, center } = measureElevation(elevation)
  const { quad, ridge } = elevation
  const { m } = frame(elevation)
  const limit = Number.isFinite(maxSize) ? clamp(Math.floor(maxSize), 1, 4096) : 1536
  const length = (a, b) => Math.hypot((b.x - a.x) * image.width, (b.y - a.y) * image.height)
  let w = (length(quad[0], quad[1]) + length(quad[3], quad[2])) / 2
  let h = (length(quad[0], quad[3]) + length(quad[1], quad[2])) / 2
  if (aspect > 0.01 && aspect < 100) {
    if (w / h > aspect) h = w / aspect
    else w = h * aspect
  }
  const result = { wall: sample(image, target(w, h, limit), m), roof: null, gable: null }
  if (rise <= 0.025) return result
  const surface = target(w, h * rise, limit)
  if (span <= 0.1) {
    const top = [project(m, 0, -rise), project(m, 1, -rise)]
    const g = map([...top, quad[1], quad[0]])
    if (!g) return result
    const { width, height, data } = sample(image, surface, g)
    // Extend the triangle's edge colour into unused UVs. Mipmaps cannot
    // pick up a halo of sky or alpha through the sloping edges.
    const rgba = new Uint32Array(data.buffer)
    for (let row = height - 1; row >= 0; row--) {
      const t = (row + 0.5) / height
      const x = unit(center) * (1 - t) * width
      const pad = Math.max(2, width * 0.008)
      const a = clamp(Math.ceil(x + pad), 0, width - 1),
        b = clamp(Math.floor(x + t * width - pad - 1), 0, width - 1)
      const start = row * width
      if (b < a) {
        const mid = Math.min(width - 1, Math.floor(width / 2))
        const source = Math.min(height - 1, row + 1) * width + mid
        rgba.fill(rgba[source], start, start + width)
      } else {
        rgba.fill(rgba[start + a], start, start + a)
        rgba.fill(rgba[start + b], start + b + 1, start + width)
      }
    }
    result.gable = surface
  } else {
    const g = map([ridge[0], ridge[1], quad[1], quad[0]])
    if (!g) return result
    const du = clamp(2 / Math.max(1, length(...ridge)), 0.012, 0.1)
    const dv = clamp(2 / Math.max(1, h * rise), 0.018, 0.1)
    const inset = map([
      project(g, du, dv),
      project(g, 1 - du, dv),
      project(g, 1 - du, 1 - dv),
      project(g, du, 1 - dv),
    ])
    if (inset) result.roof = sample(image, surface, inset)
  }
  return result
}
