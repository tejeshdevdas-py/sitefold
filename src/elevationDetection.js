import { clamp, pt } from './geometry.js'

const unit = (x) => clamp(x, 0, 1)

// Downsample once. The Hough accumulator, profile fitting and memory use
// depend on this working image, never on a phone camera's sensor resolution.
function thumbnail({ width, height, data }) {
  const scale = Math.min(1, 448 / Math.max(width, height))
  if (scale === 1) return { w: width, h: height, p: data }
  const w = Math.max(1, Math.round(scale * width)),
    h = Math.max(1, Math.round(scale * height))
  const p = new Uint8ClampedArray(4 * w * h)
  const n = Math.min(4, Math.ceil(1 / scale))
  let i = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0
      for (let j = 0; j < n; j++)
        for (let k = 0; k < n; k++) {
          const row = Math.floor(((y + (j + 0.5) / n) * height) / h)
          const col = Math.floor(((x + (k + 0.5) / n) * width) / w)
          const off = 4 * (row * width + col)
          r += data[off]
          g += data[off + 1]
          b += data[off + 2]
        }
      p[i++] = r / (n * n)
      p[i++] = g / (n * n)
      p[i++] = b / (n * n)
      p[i++] = 255
    }
  return { w, h, p }
}

function difference(p, a, b) {
  return (Math.abs(p[a] - p[b]) + Math.abs(p[a + 1] - p[b + 1]) + Math.abs(p[a + 2] - p[b + 2])) / 3
}

// The first persistent break in each sky column is a skyline candidate.
// Follow gradual changes in brightness instead of thresholding a blue hue.
function skyline({ w, h, p }) {
  const stride = w * 4
  const sky = []
  for (let x = 0; x < w; x++) {
    const off = x * 4
    const r = p[off],
      g = p[off + 1],
      b = p[off + 2]
    const plausible =
      (b > 110 && b > r + 15 && b >= g - 8 && g >= r - 10) ||
      (Math.min(r, g, b) > 105 && Math.max(r, g, b) - Math.min(r, g, b) < 48)
    let top = h
    if (plausible)
      for (let y = 1; y < h - 3; y++) {
        const i = off + y * stride
        const above = i - stride
        if (
          difference(p, above, i + stride) < 18 ||
          difference(p, above, i + 2 * stride) < 18 ||
          (y > 1 && difference(p, above - stride, i + 2 * stride) < 14)
        )
          continue
        top = difference(p, above, i) >= difference(p, i, i + stride) ? y : y + 1
        break
      }
    sky.push(pt((x + 0.5) / w, plausible ? top / h : 1))
  }
  return sky
}

// Normal colour contrast across a pair of narrow strips. Thin the response
// to one pixel before voting to keep brickwork and foliage from dominating.
function edges({ w, h, p }, vertical) {
  const width = vertical ? w : h,
    height = vertical ? h : w
  const across = vertical ? 4 : w * 4,
    along = vertical ? w * 4 : 4
  const field = new Float32Array(width * height)
  const events = []
  const row = new Float32Array(width)
  for (let y = 0; y < height; y++) {
    for (let x = 2; x < width - 1; x++) {
      const i = along * y + across * x
      let v = 0,
        peak = 0
      for (let j = i; j < i + 3; j++) {
        const d = Math.abs(p[j] + p[j + across] - p[j - across] - p[j - 2 * across])
        v += d
        peak = Math.max(peak, d)
      }
      row[x] = (v + 3 * peak) / 12
    }
    for (let x = 2; x < width - 1; x++) {
      const v = row[x]
      if (v < 14 || v <= row[x - 1] || v < row[x + 1]) continue
      const score = unit((v - 8) / 42)
      field[y * width + x] = score
      if (score >= 0.25) events.push(x, y + 0.5, score)
    }
  }
  return { width, height, field, events, p }
}

// The independent coordinate is the row for near-vertical lines, or the
// column for near-horizontal ones. Edge coordinates denote pixel boundaries.
function peaks({ width, height, events }) {
  const votes = new Float32Array(width + height + 6)
  const candidates = []
  const step = Math.ceil(events.length / 60000) || 1
  const slices = Math.floor((0.35 * height) / 2)
  for (let k = -slices; k <= slices; k++) {
    const m = (2 * k) / height
    const bias = Math.floor(height * 0.5) + 3
    votes.fill(0)
    for (let i = 0; i < events.length; i += 3 * step) {
      const offset = Math.round(events[i] - events[i + 1] * m) + bias
      votes[offset] += events[i + 2]
    }
    for (let i = 2; i < votes.length - 2; i++) {
      if (votes[i] <= votes[i - 1] || votes[i] < votes[i + 1]) continue
      const weight = votes[i] + 0.72 * (votes[i - 1] + votes[i + 1])
      if (weight * step > height * 0.067) candidates.push({ b: i - bias, m, weight })
    }
  }
  return candidates.sort((a, b) => b.weight - a.weight)
}

const at = (line, y) => line.m * y + line.b
function refine({ width, height, field }, initial) {
  let line = initial
  const values = new Float32Array(height),
    hits = new Float32Array(height)
  for (let pass = 0; pass < 2; pass++) {
    let start = 0,
      end = 0,
      from = 0,
      best = 0,
      sum = 0
    for (let y = 0; y < height; y++) {
      const x = at(line, y + 0.5)
      const mid = Math.round(x)
      let strength = 0
      for (let z = Math.max(2, mid - 2); z <= Math.min(width - 2, mid + 2); z++) {
        const s = field[y * width + z] * (1 - 0.18 * Math.abs(z - x))
        if (s > strength) {
          strength = s
          hits[y] = z
        }
      }
      values[y] = strength
      sum += strength - 0.34
      if (sum < 0) {
        sum = 0
        from = y + 1
      }
      if (sum > best) {
        best = sum
        start = from
        end = y + 1
      }
    }
    if (end - start < height * 0.125) return null
    let sw = 0,
      sx = 0,
      sy = 0,
      syy = 0,
      sxy = 0
    for (let y = start; y < end; y++) {
      const w = values[y],
        x = hits[y],
        t = y + 0.5
      sw += w
      sx += w * x
      sy += w * t
      syy += w * t * t
      sxy += w * x * t
    }
    if (sw < 2) return null
    const m = (sw * sxy - sx * sy) / (sw * syy - sy * sy)
    line = { m, b: (sx - m * sy) / sw, start, end, strength: sw / (end - start), rank: best }
  }
  // A rake can touch an almost vertical wall for a few pixels. A corner
  // needs a sustained run on the fitted line, not just this short crossing.
  const n = Math.max(4, Math.round((line.end - line.start) * 0.065))
  const full = line.strength * n * 0.68
  let first = height,
    last = 0,
    strength = 0
  const reliable = (y) => (Math.abs(at(line, y + 0.5) - hits[y]) <= 1.05 ? values[y] : 0)
  for (let y = line.start; y < line.end; y++) {
    strength += reliable(y)
    if (y >= line.start + n) strength -= reliable(y - n)
    if (strength >= full && y >= line.start + n - 1) {
      first = Math.min(first, y - n + 1)
      last = y + 1
    }
  }
  if (last - first > 0.6 * (line.end - line.start)) {
    line.start = first
  }
  return line
}

function lines(axis) {
  const result = []
  const seen = []
  const similar = (a, b, t) =>
    Math.abs(at(a, axis.height / 2) - at(b, axis.height / 2)) < t &&
    Math.abs(a.m - b.m) * axis.height < 2 * t
  for (const candidate of peaks(axis)) {
    if (seen.some((s) => similar(candidate, s, 2.4))) continue
    seen.push(candidate)
    const line = refine(axis, candidate)
    if (line && Math.abs(line.m) < 0.4 && !result.some((s) => similar(line, s, 2))) result.push(line)
    if (seen.length >= 70) break
  }
  return result.sort((a, b) => b.rank - a.rank).slice(0, 22)
}

function intersection(side, edge) {
  const y = (edge.b + side.b * edge.m) / (1 - side.m * edge.m)
  return pt(at(side, y), y)
}

// Coherent differences across broad strips survive tile courses and other
// repeated surface detail. A window head seldom spans the entire facade.
function seam(axis, a, b, height) {
  const { p, width: h, height: w } = axis
  const step = Math.max(2, Math.round(height * 0.015))
  const rim = step * 2 + 1
  let score = 0
  for (let i = 0; i < 20; i++) {
    const t = (i + 0.5) / 20
    const x = Math.floor(a.x + t * (b.x - a.x)),
      y = Math.round(a.y + t * (b.y - a.y))
    if (x < 0 || x >= w || y < rim || y > h - rim) continue
    const off = (x + y * w) * 4,
      s = step * w * 4,
      k = w * 4
    let contrast = 0
    for (let j = off; j < off + 3; j++) {
      contrast += Math.abs(
        p[j - s] + p[j - 2 * s] + p[j - s - k] - p[j + s] - p[j + 2 * s] - p[j + s + k],
      )
    }
    score += unit((contrast / 9 - 18) / 30)
  }
  return unit((score / 20 - 0.4) / 0.6)
}

// A gable end may have continuous brickwork up to its peak. Where the
// skyline drops into open sky, its last roof pixel gives a virtual eave.
function rake(side, sky, h, sign) {
  const y = side.start,
    size = side.end - side.start
  const x = Math.floor(at(side, y))
  const gap = Math.ceil(sky.length * 0.07)
  for (let i = -1; i < gap; i++) {
    const j = x + i * sign
    const edge = sky[j]?.y * h
    if (Math.abs(y - edge) > size * 0.12) continue
    if (sky[j + sign]?.y * h > edge + size * 0.16 && sky[j + 2 * sign]?.y * h > edge + size * 0.16)
      return edge
  }
}

function crossLines(left, right, axis, spans, top, sky) {
  const key = top ? 'start' : 'end'
  const x1 = at(left, left[key]),
    x2 = at(right, right[key])
  const m = (right[key] - left[key]) / (x2 - x1)
  const inferred = { m, b: left[key] - x1 * m }
  const { width: h, height: w, field } = axis
  const candidates = []
  const meanHeight = (left.end - left.start + right.end - right.start) / 2
  const edges = [inferred, ...spans]
  if (top) {
    const a = rake(left, sky, h, -1),
      b = rake(right, sky, h, 1)
    if (a && b) {
      const m = (b - a) / (at(right, b) - at(left, a))
      edges.push({ m, b: a - at(left, a) * m, sky: true })
    }
  }
  for (const edge of edges) {
    if (Math.abs(edge.m) > 0.42) continue
    const a = intersection(left, edge),
      b = intersection(right, edge)
    if (
      a.x < -0.02 * w ||
      b.x > 1.02 * w ||
      b.x - a.x < w * 0.2 ||
      a.y < 0 ||
      b.y < 0 ||
      a.y > h ||
      b.y > h
    )
      continue
    const da = (a.y - left[key]) / meanHeight,
      db = (b.y - right[key]) / meanHeight
    if (Math.min(da, db) < -0.26 || Math.max(da, db) > (top ? 0.55 : 0.23)) continue
    if (top && Math.min(a.y, b.y) < h * 0.04) continue
    if (!top && Math.max(a.y, b.y) < h * 0.48) continue
    let support = 0
    for (let j = 0; j < 40; j++) {
      const x = Math.floor(a.x + ((b.x - a.x) * (j + 0.5)) / 40)
      if (x < 0 || x >= w) continue
      const y = Math.round(at(edge, x + 0.5))
      let best = 0
      for (let z = Math.max(2, y - 1); z <= Math.min(h - 2, y + 1); z++)
        best = Math.max(best, field[x * h + z])
      support += best / 40
    }
    const error = (Math.abs(da) + Math.abs(db)) / 2
    const close = 1 / (1 + error * 10)
    const evidence = top ? unit((support - 0.48) / 0.52) : support
    const visibleRake =
      edge.sky && sky[Math.floor((a.x + b.x) / 2)].y * h < (a.y + b.y) / 2 - 0.1 * meanHeight
    const score =
      (top ? 1.05 : 1.55) * close +
      evidence -
      Math.abs(da - db) * 0.7 +
      seam(axis, a, b, meanHeight) * (top ? 1.13 : 0.4) +
      (visibleRake ? clamp((1 - support) * 4, 0.2, 1) : 0)
    candidates.push({ a, b, support, score, m: edge.m })
  }
  return candidates.sort((a, b) => b.score - a.score).slice(0, 5)
}

// Outside a facade the skyline normally falls away. The outline itself,
// continuity of both sides, wall aspect and eave/base evidence must agree.
export function findFacade(image, aspect) {
  const reduced = thumbnail(image)
  const { w, h } = reduced
  if (Math.min(w, h) < 32) return null
  const sky = skyline(reduced)
  const sides = lines(edges(reduced, true))
  const horizontal = edges(reduced, false)
  const spans = lines(horizontal)
  let best
  for (const left of sides)
    for (const right of sides) {
      const l = at(left, h / 2),
        r = at(right, h / 2)
      if (r - l < w * 0.24 || l > w * 0.62 || r < w * 0.38) continue
      const shared = Math.min(left.end, right.end) - Math.max(left.start, right.start)
      if (shared < h * 0.12) continue
      const tops = crossLines(left, right, horizontal, spans, true, sky)
      const bases = crossLines(left, right, horizontal, spans, false)
      for (const top of tops)
        for (const base of bases) {
          const a = top.a,
            b = top.b,
            c = base.b,
            d = base.a
          const lh = d.y - a.y,
            rh = c.y - b.y
          if (Math.min(lh, rh) < h * 0.16 || Math.min(lh, rh) < 0.56 * Math.max(lh, rh)) continue
          const width = (b.x - a.x + c.x - d.x) / 2,
            height = (lh + rh) / 2
          const fit = aspect ? Math.abs(Math.log(width / height / aspect)) : 0
          if (fit > 1.05) continue
          let outside = 0
          for (const [side, y, sign] of [
            [left, a.y, -1],
            [right, b.y, 1],
          ]) {
            for (const t of [0.18, 0.42, 0.66]) {
              const row = y + t * height
              const x = clamp(Math.floor(at(side, row) + sign * width * (0.012 + 0.07 * t)), 0, w - 1)
              const s = sky[x].y * h
              if (s >= row && s < h) outside += 1 / 6
            }
          }
          const strength = (left.strength + right.strength) / 2
          const centrality = Math.abs((l + r) / w - 1)
          const tilt = Math.abs(left.m) + Math.abs(right.m) + Math.abs(top.m) + Math.abs(base.m)
          const score =
            top.score +
            base.score +
            1.8 * strength +
            width / w +
            height / h +
            1.5 * outside -
            0.9 * centrality -
            0.5 * tilt -
            3.65 * Math.max(0, fit - 0.065)
          if (best && score <= best.score) continue
          const quad = [a, b, c, d].map((p) => pt(unit(p.x / w), unit(p.y / h)))
          const evidence = 0.46 * strength + 0.13 * top.support + 0.14 * base.support + 0.27 * outside
          const confidence = unit(evidence * (1 - 0.45 * fit) * (1 - centrality * 0.4))
          best = { quad, confidence, sky, score }
        }
    }
  return best
}
