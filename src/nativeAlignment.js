import { exteriorFrame, facadeBearing } from './exterior.js'
import { facadeTargets } from './facadeMatch.js'
import { clamp, inside } from './geometry.js'

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a) => {
  const k = Math.hypot(...a)
  return a.map((v) => v / k)
}
const minus = (a) => a.map((v) => -v)
const sorted = (a) => a.sort((a, b) => a - b)
const at = (a, q) => a[Math.floor(q * (a.length - 1))]
const quarterTurn = ([x, y, z]) => [z, y, minus(x)]

// Fixed-size surface samples keep high-detail reconstructions bounded. An area
// sampler prevents retessellated balconies from outweighing broad flat walls.
// Keep ground separate, so even a large horizontal plane cannot win the yaw vote.
function samples({ vertices: v, faces: f }) {
  const ranks = new Float32Array(f.length / 3)
  let walls = 0,
    flat = 0
  for (let i = 0; i < f.length; i += 3) {
    const a = 3 * f[i],
      b = 3 * f[i + 1],
      c = 3 * f[i + 2]
    const x = v[b] - v[a],
      y = v[b + 1] - v[a + 1],
      z = v[b + 2] - v[a + 2]
    const u = v[c] - v[a],
      w = v[c + 1] - v[a + 1],
      t = v[c + 2] - v[a + 2]
    const nx = y * t - z * w,
      ny = z * u - x * t,
      nz = x * w - y * u
    const area = Math.sqrt(nx * nx + ny * ny + nz * nz)
    if (!(area > 0)) continue
    if (Math.abs(ny) < area * 0.42) {
      ranks[i / 3] = area
      walls += area
    } else if (Math.abs(ny) > area * 0.94) {
      ranks[i / 3] = -area
      flat += area
    }
  }
  if (!(walls > 0))
    throw Error('No vertical walls found. Include views around the building at ground level.')
  const points = [],
    ground = []
  let wallStep = walls / 15000,
    flatStep = flat / 3000,
    remaining = wallStep / 2,
    level = flatStep / 2
  // Repeatable, area-uniform barycentric coordinates.
  let seed = 90317
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let j = 0; j < ranks.length; j++) {
    const area = ranks[j]
    if (!area) continue
    const vertical = area > 0
    const count = Math.max(
      0,
      1 +
        Math.floor(
          (Math.abs(area) - (vertical ? remaining : level)) / (vertical ? wallStep : flatStep),
        ),
    )
    if (vertical) remaining += wallStep * count - area
    else level += flatStep * count + area
    if (!count) continue
    const a = 3 * f[3 * j],
      b = 3 * f[3 * j + 1],
      c = 3 * f[3 * j + 2]
    const p = [v[a], v[a + 1], v[a + 2]],
      q = p.map((t, k) => v[b + k] - t),
      r = p.map((t, k) => v[c + k] - t)
    const n = unit(cross(q, r))
    for (let i = 0; i < count; i++) {
      const u = Math.sqrt(rand()),
        w = u * rand()
      const xyz = [
        p[0] + (u - w) * q[0] + w * r[0],
        p[1] + (u - w) * q[1] + w * r[1],
        p[2] + (u - w) * q[2] + w * r[2],
      ]
      if (vertical) points.push({ p: xyz, n })
      else ground.push(xyz)
    }
  }
  return { points, ground }
}

// USDZ coordinates use +Y up. Recover small pitch and roll errors from the
// two strongest perpendicular wall families, treating ±normals alike.
function wallAxes(points) {
  const count = 90,
    histogram = new Float32Array(count)
  for (const { n } of points) {
    const angle = Math.atan2(n[2], n[0])
    const i = Math.round((angle * 2 * count) / Math.PI + 2 * count) % count
    for (let d = -9; d <= 9; d++) histogram[(i + d + count) % count] += 10 - Math.abs(d)
  }
  const theta = (histogram.indexOf(Math.max(...histogram)) * Math.PI) / (2 * count)
  const c = Math.cos(theta),
    s = Math.sin(theta)
  let x = [c, 0, s],
    z = [-s, 0, c],
    y
  for (const tolerance of [0.87, 0.94, 0.98]) {
    const mean = (axis) => {
      const sum = [0, 0, 0]
      let num = 0
      for (const { n } of points) {
        const d = dot(n, axis)
        if (Math.abs(d) < tolerance) continue
        num++
        for (let i = 0; i < 3; i++) sum[i] += Math.sign(d) * n[i]
      }
      if (num < points.length * 0.035)
        throw Error('Include both front and side walls with overlapping views around corners.')
      return unit(sum)
    }
    const a = mean(x),
      b = mean(z)
    y = unit(cross(b, a))
    const perpendicular = cross(y, b)
    x = unit(a.map((t, i) => t + perpendicular[i]))
    z = cross(x, y)
  }
  if (!(y[1] > 0.89)) throw Error('Check the model orientation and capture the building upright.')
  return [x, y, z]
}

function supports(values, tolerance, minCount) {
  let a = sorted(values)
  const peaks = []
  while (a.length >= minCount && peaks.length < 5) {
    let start = 0,
      best = 0
    for (let i = 0, j = 0; i < a.length; i++) {
      while (j < a.length && a[j] - a[i] <= 2 * tolerance) j++
      if (j - i > best) {
        best = j - i
        start = i
      }
    }
    if (best < minCount) break
    const peak = a[start + (best >> 1)]
    peaks.push(peak)
    a = a.filter((p) => Math.abs(p - peak) > 3 * tolerance)
  }
  return sorted(peaks)
}

function scene(mesh) {
  const { points, ground } = samples(mesh)
  const frame = wallAxes(points)
  const positions = frame.map((axis) => points.map(({ p }) => dot(p, axis)))
  const range = (a) => {
    const b = sorted(a.slice())
    return at(b, 0.93) - at(b, 0.07)
  }
  const radius = Math.max(range(positions[0]), range(positions[2]))
  if (!(radius > 1e-6)) throw Error('The reconstructed walls have no measurable width.')
  const peaks = [0, 2].map((k) => {
    const candidates = positions[k].filter((v, i) => Math.abs(dot(points[i].n, frame[k])) > 0.92)
    return supports(candidates, radius * 0.008, Math.max(160, candidates.length * 0.065))
  })
  if (!peaks[0].length || !peaks[1].length || peaks[0].length + peaks[1].length < 3)
    throw Error('Capture at least one pair of opposing walls and an adjacent wall to set scale.')
  const levels = ground.map((p) => dot(p, frame[1]))
  return { frame, positions, peaks, ground: supports(levels, radius * 0.005, 120) }
}

// Rasterize only exterior wall runs. A neighbouring room can cover part of a
// measured edge. Testing both sides of each sample excludes shared partitions.
function survey(floors) {
  const rooms = floors.flatMap((f) => f.rooms)
  if (!rooms.length) throw Error('Scan the interior and align the floors first.')
  const levels = floors.map((f) => ({
    rooms: f.rooms.map((r) => ({ ...r, openings: r.openings || [] })),
  }))
  const angle = facadeBearing(levels),
    view = exteriorFrame(levels, angle)
  const { w, d } = view
  const c = Math.cos((angle * Math.PI) / 180),
    s = Math.sin((angle * Math.PI) / 180)
  const cx = view.x + w / 2,
    cz = view.y + d / 2
  const pitch = Math.max(0.12, Math.max(w, d) / 100)
  const gridWidth = Math.ceil(w / pitch) + 7,
    gridDepth = Math.ceil(d / pitch) + 7
  const targets = facadeTargets(levels, angle)
  const bands = [],
    segments = [null]
  let total = 0,
    base = 0
  for (const floor of levels) {
    const height = floor.rise || Math.max(0, ...floor.rooms.map((r) => r.height)) || 2.7
    const grid = new Int32Array(gridWidth * gridDepth)
    const distances = new Float32Array(grid.length).fill(Infinity)
    for (const room of floor.rooms) {
      for (const [i, p] of room.points.entries()) {
        const b = room.points[(i + 1) % room.points.length]
        const dx = b.x - p.x,
          dz = b.y - p.y,
          len = Math.hypot(dx, dz)
        const n = Math.ceil(len / pitch)
        const line = {
          x: p.x * c + p.y * s - cx,
          z: -p.x * s + p.y * c - cz,
          nx: (dz * c - dx * s) / len,
          nz: -(dx * c + dz * s) / len,
        }
        for (let j = 0; j < n; j++) {
          const x = p.x + ((j + 0.5) * dx) / n,
            z = p.y + ((j + 0.5) * dz) / n
          if (
            floor.rooms.some(
              (r) =>
                r !== room &&
                (inside({ x: x - (0.035 * dz) / len, y: z + (0.035 * dx) / len }, r.points) ||
                  inside({ x: x + (0.035 * dz) / len, y: z - (0.035 * dx) / len }, r.points)),
            )
          )
            continue
          const a = (x * c + z * s - view.x) / pitch + 3,
            h = (-x * s + z * c - view.y) / pitch + 3
          const id = ++total
          segments.push(line)
          for (let row = Math.round(h) - 2; row <= Math.round(h) + 2; row++) {
            for (let col = Math.round(a) - 2; col <= Math.round(a) + 2; col++) {
              const index = row * gridWidth + col
              const d2 = (row - h) ** 2 + (col - a) ** 2
              if (d2 < distances[index] && d2 < 4.2) {
                distances[index] = d2
                grid[index] = id
              }
            }
          }
        }
      }
    }
    bands.push({ base, top: base + height, grid })
    base += height
  }
  const box = exteriorFrame(levels)
  if (!(w > 0.3 && d > 0.3 && base > 0.3 && total > 3))
    throw Error('Check the room widths and floor heights.')
  return {
    w,
    d,
    c,
    s,
    cx,
    cz,
    pitch,
    gridWidth,
    gridDepth,
    total,
    bands,
    segments,
    targets,
    bounds: [box.x, box.y, box.w, box.d, base],
    height: base,
  }
}

function baselines(walls, span) {
  const pairs = []
  for (let i = 0; i < walls.length; i++) {
    for (let j = i + 1; j < walls.length; j++)
      pairs.push({ width: walls[j] - walls[i], center: (walls[i] + walls[j]) / 2 })
  }
  if (walls.length === 1)
    for (const side of [-1, 1]) pairs.push({ width: 0, center: walls[0], shift: (side * span) / 2 })
  return pairs
}

function fit(positions, ground, plan, xPair, zPair) {
  const { w, d, pitch, gridWidth, gridDepth } = plan
  const a = xPair.width,
    b = zPair.width
  const scale = (w * a + d * b) / (a * a + b * b)
  const mismatch = Math.max(
    a ? Math.abs((scale * a) / w - 1) : 0,
    b ? Math.abs((scale * b) / d - 1) : 0,
  )
  if (!Number.isFinite(scale) || mismatch > 0.16) return
  const tx = -scale * xPair.center + (xPair.shift || 0),
    tz = -scale * zPair.center + (zPair.shift || 0)
  const [X, Y, Z] = positions
  const heights = []
  for (let i = 0; i < Y.length; i += 3) {
    const x = X[i] * scale + tx,
      z = Z[i] * scale + tz
    if (Math.abs(x) < w / 2 + 0.24 && Math.abs(z) < d / 2 + 0.24) heights.push(Y[i] * scale)
  }
  if (heights.length < Y.length * 0.12) return
  sorted(heights)
  const wallBase = at(heights, 0.02) - 0.02 * plan.height
  const possible = ground
    .map((g) => g * scale)
    .filter((h) => Math.abs(h - wallBase) < Math.min(0.6, plan.height * 0.13))
  const floor = possible.sort((a, b) => Math.abs(a - wallBase) - Math.abs(b - wallBase))[0]
  const ty = -(floor ?? wallBase)
  const seen = new Uint8Array(plan.total + 1)
  let matched = 0,
    covered = 0,
    eligible = 0
  const residuals = []
  for (let i = 0; i < Y.length; i += 3) {
    const y = Y[i] * scale + ty
    if (y < -0.1 || y > plan.height + 0.1) continue
    eligible++
    const col = Math.round((X[i] * scale + tx + w / 2) / pitch + 3)
    const row = Math.round((Z[i] * scale + tz + d / 2) / pitch + 3)
    if (col < 0 || col >= gridWidth || row < 0 || row >= gridDepth) continue
    const band = plan.bands.find((b) => y < b.top)
    if (!band) continue
    const key = band.grid[row * gridWidth + col]
    if (!key) continue
    const line = plan.segments[key]
    residuals.push(
      Math.abs(line.nx * (X[i] * scale + tx - line.x) + line.nz * (Z[i] * scale + tz - line.z)),
    )
    matched++
    if (!seen[key]) {
      seen[key] = 1
      covered++
    }
  }
  const coverage = covered / plan.total
  const inlier = matched / Math.max(eligible, Y.length / 8)
  const partial = !(a && b)
  const geometry = 0.52 * coverage + 0.48 * inlier - mismatch - (partial ? 0.055 : 0)
  // Similar footprints at different building heights can yield convincing
  // horizontal matches. Ignore the tails to allow for dormers and stepped terrain.
  const heightRatio = (at(heights, 0.9) - at(heights, 0.1)) / (0.8 * plan.height)
  if (coverage < 0.32 || inlier < 0.35 || geometry < 0.41 || heightRatio < 0.56 || heightRatio > 2.3)
    return
  return {
    geometry,
    coverage,
    residual: at(sorted(residuals), 0.5),
    partial,
    heightRatio,
    scale,
    tx,
    ty,
    tz,
    inferred: floor === undefined,
  }
}

function candidates(mesh, plan) {
  const sceneData = scene(mesh)
  let { frame, positions, peaks } = sceneData
  const possible = []
  for (let turn = 0; turn < 4; turn++) {
    let best
    for (const a of baselines(peaks[0], plan.w)) {
      for (const b of baselines(peaks[1], plan.d)) {
        const candidate = fit(positions, sceneData.ground, plan, a, b)
        if (candidate && (!best || candidate.geometry > best.geometry)) best = candidate
      }
    }
    if (best) possible.push({ ...best, frame })
    frame = quarterTurn(frame)
    positions = quarterTurn(positions)
    peaks = [peaks[1], minus(peaks[0]).reverse()]
  }
  if (!possible.length)
    throw Error(
      'The exterior and interior do not match. Check the floor dimensions and include all sides.',
    )
  return possible
}
// Render a small orthographic window onto each surveyed facade directly from
// the triangle UVs. Texture seams can split every corner of the native mesh.
function textureSupport(mesh, pixels, pose, plan) {
  const { coords, faces, vertices } = mesh
  const { w, d, height, targets } = plan
  if (!coords || !pixels?.data || !Object.values(targets).some((t) => t.length)) return
  const ppm = Math.min(32, 480 / Math.max(w, d, height))
  if (ppm < 5) return
  const local = transform(vertices, pose.frame, pose.scale, [pose.tx, pose.ty, pose.tz])
  const radius = Math.round(ppm * 0.45)
  const profile = new Float32Array(2 * radius + 1)
  let windows = 0
  let total = 0,
    mass = 0,
    lines = 0
  for (const [side, name] of ['front', 'right', 'back', 'left'].entries()) {
    const openings = targets[name]
    if (!openings.length) continue
    const width = side % 2 ? d : w
    const span = side % 2 ? w : d
    const col = Math.ceil(width * ppm),
      row = Math.ceil(height * ppm)
    const rgb = new Uint8ClampedArray(col * row * 3)
    const filled = new Uint8Array(col * row)
    const axis = side % 2 ? 2 : 0
    const nx = side === 1 || side === 2 ? -1 : 1,
      nz = side < 2 ? 1 : -1
    let budget = col * row * 12
    for (let i = 0; i < faces.length && budget > 0; i += 3) {
      const a = 3 * faces[i],
        b = 3 * faces[i + 1],
        c = 3 * faces[i + 2]
      const r = 2 - axis
      const gap = ((local[a + r] + local[b + r] + local[c + r]) / 3) * nz - span / 2
      if (Math.abs(gap) > 0.23) continue
      const x0 = (nx * local[a + axis] + width / 2) * ppm,
        y0 = (height - local[a + 1]) * ppm
      const dx = nx * (local[b + axis] - local[a + axis]) * ppm,
        dy = (local[a + 1] - local[b + 1]) * ppm
      const ex = nx * (local[c + axis] - local[a + axis]) * ppm,
        ey = (local[a + 1] - local[c + 1]) * ppm
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 0.002) continue
      const x1 = Math.max(0, Math.floor(x0 + Math.min(0, dx, ex))),
        x2 = Math.min(col - 1, Math.ceil(x0 + Math.max(0, dx, ex)))
      const y1 = Math.max(0, Math.floor(y0 + Math.min(0, dy, ey))),
        y2 = Math.min(row - 1, Math.ceil(y0 + Math.max(0, dy, ey)))
      if (x1 > x2 || y1 > y2) continue
      budget -= (x2 - x1 + 1) * (y2 - y1 + 1)
      for (let y = y1; y <= y2; y++)
        for (let x = x1; x <= x2; x++) {
          const s = ((x - x0) * ey - (y - y0) * ex) / den,
            t = ((y - y0) * dx - (x - x0) * dy) / den
          if (s < 0 || t < 0 || s + t > 1) continue
          const index = i * 2
          const u = (1 - s - t) * coords[index] + s * coords[index + 2] + t * coords[index + 4]
          const v = (1 - s - t) * coords[index + 1] + s * coords[index + 3] + t * coords[index + 5]
          const source =
            4 *
            (Math.round((1 - v / 65535) * (pixels.height - 1)) * pixels.width +
              Math.round((u / 65535) * (pixels.width - 1)))
          const target = y * col + x
          filled[target] = 1
          for (let k = 0; k < 3; k++) rgb[3 * target + k] = pixels.data[source + k]
        }
    }
    function contrast(x, y, dx, dy, lo, hi) {
      let best = 0
      for (let shift = lo; shift <= hi; shift++) {
        let sum = 0
        for (let i = 0; i < 12; i++) {
          const t = 0.07 + (i * 0.86) / 11
          const a = Math.round((x + t * dx) * ppm) + (dy ? shift : 0)
          const b = Math.round((y + t * dy) * ppm) + (dx ? shift : 0)
          if (a < 2 || a >= col - 2 || b < 2 || b >= row - 2) continue
          const idx = b * col + a
          const u = idx - (dy ? 2 : 2 * col),
            v = 2 * idx - u
          if (!filled[u] || !filled[v]) continue
          let magnitude = 0
          for (let k = 0; k < 3; k++) magnitude += Math.abs(rgb[3 * u + k] - rgb[3 * v + k])
          sum += Math.min(magnitude / 240, 1)
        }
        best = Math.max(best, sum / 12)
      }
      return best
    }
    function edge(x, y, dx, dy, weight) {
      const best = contrast(x, y, dx, dy, -3, 3)
      total += best * weight
      mass += weight
      if (best > 0.32) lines++
    }
    for (const box of openings.slice(0, 48)) {
      const x = box.x * width,
        y = box.y * height,
        b = box.w * width,
        h = box.h * height
      const weight = box.door ? 3 : 1
      edge(x, y, 0, h, weight)
      edge(x + b, y, 0, h, weight)
      edge(x, y, b, 0, weight)
      if (!box.door) {
        edge(x, y + h, b, 0, weight)
        if (!pose.inferred) continue
        windows++
        // A missing ground plane leaves the height uncertain. Find the
        // common shift of sill and lintel edges, allowing for window trim.
        for (let shift = -radius; shift <= radius; shift++) {
          let score = 0
          for (let trim = -2; trim <= 2; trim++) {
            score = Math.max(
              score,
              contrast(x, y, b, 0, shift + trim, shift + trim) +
                contrast(x, y + h, b, 0, shift - trim, shift - trim),
            )
          }
          profile[shift + radius] += score / 2
        }
      }
    }
  }
  pose.texture = lines >= 3 ? total / mass : 0
  if (windows >= 2) {
    const peak = profile.indexOf(Math.max(...profile))
    const others = profile.filter((_, i) => Math.abs(i - peak) > ppm * 0.16)
    if (profile[peak] > Math.max(0.45 * windows, Math.max(...others) + 0.065 * windows)) {
      pose.ty += (peak - radius) / ppm
      pose.inferred = false
    }
  }
}

function transform(vertices, axes, scale, t) {
  const out = new Float32Array(vertices.length)
  for (let i = 0; i < vertices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const n = axes[j]
      out[i + j] = scale * (n[0] * vertices[i] + n[1] * vertices[i + 1] + n[2] * vertices[i + 2]) + t[j]
    }
  }
  return out
}

function world(p, plan) {
  const { c, s, cx, cz } = plan
  const [x, y, z] = p.frame
  const tx = p.tx + cx,
    tz = p.tz + cz
  const basis = [x.map((v, i) => c * v - s * z[i]), y, z.map((v, i) => s * x[i] + c * v)]
  return { basis, t: [c * tx - s * tz, p.ty, s * tx + c * tz], scale: p.scale }
}

function relative(base, alt) {
  const m = []
  for (let i = 0; i < 3; i++) {
    const row = base.basis.map((axis) => (dot(axis, alt.basis[i]) * alt.scale) / base.scale)
    m.push(...row, alt.t[i] - dot(row, base.t))
  }
  m.push(0, 0, 0, 1)
  return m
}

export function alignNativeMesh(mesh, floors, pixels) {
  const plan = survey(floors)
  const options = candidates(mesh, plan)
  const highest = Math.max(...options.map((p) => p.geometry))
  for (const pose of options) {
    if (pose.geometry >= highest - 0.15) textureSupport(mesh, pixels, pose, plan)
    pose.score = pose.geometry + 0.54 * (pose.texture || 0)
  }
  options.sort((a, b) => b.score - a.score)
  const best = options[0],
    primary = world(best, plan)
  const alternatives = options
    .slice(1)
    .filter((p) => best.score - p.score < 0.055)
    .map((p) => relative(primary, world(p, plan)))
  const warnings = []
  let confidence = clamp(best.geometry, 0, 1)
  if (alternatives.length) {
    warnings.push(
      'Several orientations fit the measured walls. Check the entrance and choose the correct view.',
    )
    confidence *= 0.72
  }
  if (best.inferred) {
    warnings.push('Ground was not clear. Check the base of the walls against the measured floor.')
    confidence *= 0.92
  }
  if (best.partial || best.coverage < 0.7) {
    warnings.push('Some exterior walls were not observed. Check the scale and wall positions.')
    confidence *= 0.84
  }
  if (best.heightRatio < 0.75 || best.heightRatio > 1.55) {
    warnings.push(
      'The photographed walls differ in height from the survey. Check the number of storeys and scale.',
    )
    confidence *= 0.8
  }
  if (best.residual > 0.1)
    warnings.push('The median wall gap exceeds 10 cm. Check the fit before merging.')
  return {
    vertices: transform(mesh.vertices, primary.basis, primary.scale, primary.t),
    // Keep the exact pre-crop fit for the full, disk-backed reconstruction.
    // The user's later review matrix is applied on top of this transform.
    fit: [
      ...primary.basis.flatMap((axis, i) => [...axis.map((v) => v * primary.scale), primary.t[i]]),
      0,
      0,
      0,
      1,
    ],
    alternatives,
    warnings,
    confidence,
    residual: best.residual,
    bounds: plan.bounds,
  }
}
