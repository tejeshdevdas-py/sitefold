import { area, bounds, edges, pt, signed, validPoly } from './geometry.js'
import { types } from './model.js'

// All image-space positions refer to pixel boundaries. For example, a solid stroke
// covering rows [24, 32) has its centre at 28. Convert to metres only at the end.
function inkMask({ width, height, data }) {
  const count = width * height
  const pixels = new Uint8Array(count)
  const histogram = new Uint32Array(256)
  for (let i = 0, j = 0; i < count; i++, j += 4) {
    const gray = (77 * data[j] + 150 * data[j + 1] + 29 * data[j + 2]) >> 8
    pixels[i] = data[j + 3] === 255 ? gray : 255 - ((255 - gray) * data[j + 3]) / 255
    histogram[pixels[i]]++
  }
  function percentile(p) {
    let n = count * p
    for (let i = 0; i < 256; i++) if ((n -= histogram[i]) <= 0) return i
    return 255
  }
  const paper = percentile(0.5)
  const dark = percentile(0.003),
    light = percentile(0.997)
  const invert = paper - dark < light - paper
  const ink = invert ? light : dark
  if (Math.abs(ink - paper) < 35) return null
  const threshold = 0.54 * ink + 0.46 * paper
  let total = 0
  for (let i = 0; i < count; i++) {
    pixels[i] = invert ? +(pixels[i] > threshold) : +(pixels[i] < threshold)
    total += pixels[i]
  }
  return total > count * 0.35 ? null : pixels
}

// Vote for the rotation which puts the most ink transitions on common
// horizontal and vertical lines. Bound the sample to keep photos inexpensive.
function tilt(pixels, w, h) {
  const stride = Math.max(1, Math.floor(Math.sqrt((w * h) / 150000)))
  // Sample rows evenly even on noisy images. This bounds temporary storage
  // at 48 KiB instead of appending one entry per transition in a photograph.
  const sample = new Int16Array(24000)
  let length = 0
  for (let y = stride; y < h; y += stride) {
    const limit = Math.min(sample.length, 2 * Math.ceil((12000 * y) / h))
    for (let x = stride; x < w && length < limit; x += stride) {
      const i = y * w + x
      if (pixels[i] !== pixels[i - stride]) {
        sample[length++] = x
        sample[length++] = y
      }
      if (length < limit && pixels[i] !== pixels[i - w * stride]) {
        sample[length++] = y
        sample[length++] = -x
      }
    }
  }
  if (length < 80) return 0
  const size = 2 * (w + h)
  const counts = new Uint16Array(size)
  function score(angle) {
    const slope = Math.tan((angle * Math.PI) / 180)
    counts.fill(0)
    let score = 0
    for (let i = 0; i < length; i += 2) {
      const row = Math.round(sample[i] + sample[i + 1] * slope) + w + h
      score += counts[row]++
    }
    return score
  }
  const zero = score(0)
  let best = zero,
    angle = 0
  for (let k = -20; k <= 20; k++) {
    const v = score(k / 4)
    if (v > best) {
      best = v
      angle = k / 4
    }
  }
  if (best < zero * 1.12 || !angle) return 0
  const base = angle
  for (let i = -4; i <= 4; i++) {
    const a = base + i * 0.05,
      v = score(a)
    if (v > best) {
      best = v
      angle = a
    }
  }
  return (angle * Math.PI) / 180
}

function straighten(image, pixels, scale) {
  const { width: w, height: h } = image
  const angle = tilt(pixels, w, h)
  if (!angle) return { w, h, pixels, metric: (x, y) => pt(x * scale, y * scale) }
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const width = Math.ceil(w * c + h * Math.abs(s)),
    height = Math.ceil(h * c + w * Math.abs(s))
  const ox = (w - c * width + s * height) / 2,
    oy = (h - s * width - c * height) / 2
  const aligned = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    let sx = ox + c * 0.5 - s * (y + 0.5),
      sy = oy + s * 0.5 + c * (y + 0.5)
    for (let x = 0; x < width; x++, sx += c, sy += s)
      if (sx >= 0 && sx < w && sy >= 0 && sy < h)
        aligned[y * width + x] = pixels[Math.floor(sy) * w + Math.floor(sx)]
  }
  return {
    w: width,
    h: height,
    pixels: aligned,
    metric: (x, y) => pt((ox + c * x - s * y) * scale, (oy + s * x + c * y) * scale),
  }
}

// Group long collinear strokes across nearby rows. A pair of narrow ink lines
// around a blank band is also a possible wall. Leave short furniture and type out.
function axes({ w, h, pixels }, vertical, ppm) {
  const n = vertical ? h : w,
    m = vertical ? w : h
  const step = vertical ? w : 1,
    next = vertical ? 1 : w
  const minRun = Math.max(10, Math.round(ppm * 0.32))
  const join = Math.max(1, Math.round(ppm * 0.015))
  const bands = []
  let band
  for (let row = 0; row < m; row++) {
    let start = -1,
      end = 0
    for (let x = 0, i = row * next; x <= n; x++, i += step) {
      if (x < n && pixels[i]) {
        if (start === -1) start = x
        end = x + 1
      } else if (start >= 0 && (x === n || x - end >= join)) {
        if (end - start >= minRun) {
          if (!band || row - band.last > 1) {
            band = { first: row, last: row, strokes: [] }
            bands.push(band)
          }
          band.last = row
          band.strokes.push([row, start, end])
        }
        start = -1
      }
    }
  }
  // Keep solid wall cores separate from nearby dimension leaders, lettering
  // and fittings. Join only narrow parallel lines with matching extents.
  const grouped = []
  const narrow = Math.max(2, Math.round(ppm * 0.05))
  for (const band of bands) {
    let lo = n,
      hi = 0
    for (const [, a, b] of band.strokes) {
      lo = Math.min(a, lo)
      hi = Math.max(b, hi)
    }
    if (hi - lo < 0.63 * ppm) continue
    const previous = grouped.at(-1)
    if (
      previous &&
      band.last - previous.first <= 0.24 * ppm &&
      previous.last - previous.first < narrow &&
      band.last - band.first < narrow &&
      Math.min(previous.hi, hi) - Math.max(previous.lo, lo) >
        0.7 * Math.max(previous.hi - previous.lo, hi - lo)
    ) {
      previous.last = band.last
      previous.strokes.push(...band.strokes)
    } else grouped.push({ ...band, lo, hi })
  }
  const result = []
  for (const { first, last, strokes } of grouped) {
    if (last - first > Math.max(8, ppm * 0.48)) continue
    const coverage = new Uint16Array(n)
    for (const [, a, b] of strokes) for (let i = a; i < b; i++) coverage[i]++
    let thickness = 0,
      total = 0
    for (const v of coverage) {
      thickness = Math.max(thickness, v)
      if (v) total++
    }
    if (total < ppm * 0.69) continue
    const at = (first + last + 1) / 2
    const strong = Math.max(1, Math.ceil(thickness * 0.64))
    // Revisit confirmed axes without the long-run filter. This preserves
    // short piers beside corners and between two adjacent door symbols.
    if (thickness >= Math.max(3, ppm * 0.055)) {
      for (let x = 0; x < n; x++)
        if (!coverage[x]) {
          let depth = 0
          for (let y = first; y <= last; y++) depth += pixels[y * next + x * step]
          if (depth >= strong) coverage[x] = depth
        }
    }
    const spans = [],
      gaps = []
    let start = -1,
      end = 0
    for (let i = 0; i <= n; i++) {
      if (coverage[i] >= strong) {
        if (start < 0) start = i
        end = i + 1
      } else if (start >= 0 && (i === n || i - end > join)) {
        if (end - start >= Math.max(3, ppm * 0.09)) spans.push([start, end])
        start = -1
      }
    }
    const walls = []
    for (const [a, b] of spans) {
      const prev = walls.at(-1)
      if (prev) {
        const lo = prev[1],
          width = (a - lo) / ppm
        let rails = 0
        for (let i = lo; i < a; i++) if (coverage[i]) rails++
        const glazed = rails > (a - lo) * 0.62
        // A wide interruption needs substantial wall on both sides.
        // Otherwise a crossing wall can look like the end of a new span.
        const supported = Math.min(b - a, lo - prev[0]) >= minRun
        if (width <= (glazed ? 3.5 : supported ? 1.85 : 1.22)) {
          if (width >= 0.48) gaps.push({ lo, hi: a, glazed, at, vertical })
          prev[1] = b
          continue
        }
      }
      walls.push([a, b])
    }
    if (walls.length) result.push({ at, walls, gaps, thickness, total })
  }
  return result
}

// Partition the image at the wall axes, then flood cells across unblocked
// boundaries. This derives identical vertices on both sides of shared walls,
// including partial edges of L-shaped rooms.
function faces(xs, ys, ppm) {
  const cols = xs.length - 1,
    rows = ys.length - 1
  const seen = new Uint8Array(cols * rows)
  const tol = Math.max(2, 0.13 * ppm)
  const covered = (axis, a, b) => axis.walls.some(([lo, hi]) => lo <= a.at + tol && hi >= b.at - tol)
  const vertical = xs.map((axis) => ys.slice(1).map((b, j) => covered(axis, ys[j], b)))
  const horizontal = ys.map((axis) => xs.slice(1).map((b, i) => covered(axis, xs[i], b)))
  const rooms = []
  for (let cell = 0; cell < seen.length; cell++) {
    if (seen[cell]) continue
    const todo = [cell],
      segments = new Map()
    let outside = false
    seen[cell] = 1
    function visit(blocked, a, b, id, border) {
      // When both sides of a short pen stroke lead to this same face,
      // its reverse cancels it out (e.g. the leaf of a drawn door).
      if (blocked) {
        if (!segments.delete(b + ':' + a)) segments.set(a + ':' + b, [a, b])
      } else if (border) outside = true
      else if (!seen[id]) {
        seen[id] = 1
        todo.push(id)
      }
    }
    while (todo.length) {
      const k = todo.pop(),
        x = k % cols,
        y = Math.floor(k / cols)
      const tl = y * xs.length + x,
        tr = tl + 1,
        bl = tl + xs.length,
        br = bl + 1
      visit(horizontal[y][x], tl, tr, k - cols, y === 0)
      visit(vertical[x + 1][y], tr, br, k + 1, x === cols - 1)
      visit(horizontal[y + 1][x], br, bl, k + cols, y === rows - 1)
      visit(vertical[x][y], bl, tl, k - 1, x === 0)
    }
    if (outside || !segments.size) continue
    const boundary = new Map(segments.values())
    if (boundary.size !== segments.size) continue
    const first = boundary.keys().next().value
    let node = first,
      previous
    const corners = []
    do {
      const to = boundary.get(node)
      if (to == null) break
      boundary.delete(node)
      if (previous == null || node - previous !== to - node) corners.push(node)
      previous = node
      node = to
    } while (node !== first)
    // An interior island or a cut ending in this room is not a simple polygon.
    if (boundary.size || node !== first || corners.length < 4) continue
    const outline = corners.map((v) => pt(xs[v % xs.length].at, ys[Math.floor(v / xs.length)].at))
    const box = bounds(outline)
    if (Math.min(box.w, box.d) < ppm * 0.65 || signed(outline) < ppm * ppm * 0.8) continue
    rooms.push(outline)
    if (rooms.length >= 500) break
  }
  return rooms
}

// Count ink along each possible quarter-circle to identify the room into
// which a door swings and its hinge. In the absence of an arc, infer by width.
function swing({ pixels, w, h }, a, b, ppm, flip) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  let score = 0
  const pad = Math.max(1, Math.round(0.025 * ppm))
  for (let k = 1; k <= 12; k++) {
    const theta = (k * Math.PI) / 26,
      c = Math.cos(theta),
      s = Math.sin(theta) * (flip ? -1 : 1)
    const x = Math.floor(a.x + dx * c - dy * s),
      y = Math.floor(a.y + dy * c + dx * s)
    let hit = false
    for (let j = Math.max(0, y - pad); j <= Math.min(h - 1, y + pad) && !hit; j++)
      for (let i = Math.max(0, x - pad); i <= Math.min(w - 1, x + pad); i++)
        if (pixels[j * w + i]) {
          hit = true
          break
        }
    if (hit) score++
  }
  return score
}

function openings(grid, rooms, axes, ppm) {
  const byLine = new Map()
  for (const r of rooms) {
    edges(r.outline).forEach(([a, b], edge) => {
      const vertical = a.x === b.x
      const axis = vertical ? a.x : a.y
      const key = (vertical ? 'v' : 'h') + axis
      if (!byLine.has(key)) byLine.set(key, [])
      byLine.get(key).push({ r, edge, from: vertical ? a.y : a.x, to: vertical ? b.y : b.x })
    })
  }
  for (const { gaps } of axes)
    for (const { lo, hi, at, vertical, glazed } of gaps) {
      const candidates = (byLine.get((vertical ? 'v' : 'h') + at) || []).filter(
        ({ from, to }) => lo >= Math.min(from, to) && hi <= Math.max(from, to),
      )
      const point = (v) => (vertical ? pt(at, v) : pt(v, at))
      let best
      for (const { r, edge, from, to } of candidates) {
        const a = point(from < to ? lo : hi),
          b = point(from < to ? hi : lo)
        for (const flip of [false, true]) {
          // Mirroring swaps the hinge and reverses the normal; invert the sine
          // term so both arcs stay in this room.
          const score = glazed ? 0 : swing(grid, flip ? b : a, flip ? a : b, ppm, flip)
          if (best && score <= best.score) continue
          const width = (hi - lo) / ppm
          const type = glazed
            ? 'window'
            : score >= 6
              ? 'door'
              : candidates.length > 1 && width > 1.35
                ? 'passage'
                : width > 1.22
                  ? 'window'
                  : 'door'
          best = {
            r,
            score,
            opening: {
              edge,
              type,
              t: ((lo + hi) / 2 - from) / (to - from),
              width,
              flip: type === 'door' && flip,
            },
          }
        }
      }
      if (best && best.r.openings.length < 300) best.r.openings.push(best.opening)
    }
}

export function recognizePlan(imageData, metresPerPixel) {
  const { width, height, data } = imageData || {}
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 12 ||
    height < 12 ||
    Math.max(width, height) > 4096 ||
    width * height > 5000000 ||
    data?.length !== 4 * width * height ||
    !Number.isFinite(metresPerPixel) ||
    metresPerPixel <= 0 ||
    Math.max(width, height) * metresPerPixel > 200
  )
    return []
  const pixels = inkMask(imageData)
  if (!pixels) return []
  const grid = straighten(imageData, pixels, metresPerPixel)
  const ppm = 1 / metresPerPixel
  let xs = axes(grid, true, ppm),
    ys = axes(grid, false, ppm)
  const all = [...xs, ...ys]
  if (xs.length < 2 || ys.length < 2 || all.length > 300) return []
  const strengths = all.map((a) => a.thickness).sort((a, b) => b - a)
  const threshold = Math.max(1, Math.ceil(strengths[3] * 0.4))
  xs = xs.filter((a) => a.thickness >= threshold)
  ys = ys.filter((a) => a.thickness >= threshold)
  if (xs.length < 2 || ys.length < 2) return []
  const rooms = faces(xs, ys, ppm)
    .map((outline) => ({
      outline,
      points: outline.map((p) => grid.metric(p.x, p.y)),
      openings: [],
    }))
    .filter((r) => validPoly(r.points))
  openings(grid, rooms, [...xs, ...ys], ppm)
  const counts = {}
  return rooms
    .sort((a, b) => area(b.points) - area(a.points))
    .map(({ points, outline, openings }, index) => {
      const box = bounds(outline),
        size = area(points)
      const kind =
        Math.max(box.w / box.d, box.d / box.w) > 3
          ? 'hall'
          : index === 0 && size >= 14
            ? 'living'
            : size > 26
              ? 'dining'
              : size >= 12
                ? 'bedroom'
                : size >= 7
                  ? 'office'
                  : size >= 2
                    ? 'bathroom'
                    : 'other'
      const n = (counts[kind] = (counts[kind] || 0) + 1)
      return { points, openings, kind, name: types[kind][0] + (n > 1 ? ' ' + n : '') }
    })
}
