// Sitefold mesh exchange uses little-endian arrays and one re-encoded atlas.
// Only this fixed schema is accepted. No external texture or buffer URLs.
export const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function check(ok) {
  if (!ok) throw Error('Invalid reconstructed mesh. Choose a Sitefold .sfmesh file.')
}

function finite(n, low, high) {
  check(Number.isFinite(n) && n >= low && n <= high)
  return n
}

function numbers(a, length) {
  check(Array.isArray(a) && a.length === length)
  return a.map((x) => finite(x, -1e5, 1e5))
}

// Only retain an opaque native key, never a path or a user-supplied URL.
export function readDetail(raw, count) {
  const { id, triangles, pixels, views, maxWidth, maxHeight, bytes } = raw
  check(typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
  check(
    [triangles, pixels, views, maxWidth, maxHeight, bytes].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ),
  )
  check(maxWidth <= 16384 && maxHeight <= 16384 && maxWidth * maxHeight <= 64000000)
  check(
    views === count &&
      views >= 6 &&
      views <= 400 &&
      pixels >= maxWidth * maxHeight &&
      pixels <= views * maxWidth * maxHeight,
  )
  const detail = { id, triangles, pixels, views, maxWidth, maxHeight, bytes }
  if ('compact' in raw) {
    check(typeof raw.compact === 'boolean')
    detail.compact = raw.compact
  }
  if ('reprojection' in raw) detail.reprojection = finite(raw.reprojection, 0, 3)
  return detail
}

export function reconstructionMode(detail) {
  // Archives made before Compact was introduced used original resolution.
  return detail.compact ? 'Compact' : 'Original resolution'
}

function readSections(input) {
  check(Array.isArray(input) && input.length > 0 && input.length <= 50)
  let base = 0
  let segments = 0
  return input.map(({ low, high, walls }) => {
    check(low === base && finite(high, low, 1000) > low && Array.isArray(walls))
    base = high
    segments += walls.length
    check(segments <= 100000)
    return {
      low,
      high,
      walls: walls.map((line) => {
        const wall = numbers(line, 5)
        const [, , nx, ny, length] = wall
        check(Math.abs(Math.hypot(nx, ny) - 1) < 1e-4 && length > 0 && length <= 1500)
        return wall
      }),
    }
  })
}

function readFit(input) {
  const m = numbers(input, 16)
  check(m[12] === 0 && m[13] === 0 && m[14] === 0 && m[15] === 1)
  // The solve may be non-metric. Check a normalized proper similarity
  // independently of the size of one unit in reconstruction space.
  const s = Math.hypot(m[0], m[1], m[2])
  check(s > 1e-6)
  const rows = [0, 4, 8].map((i) => m.slice(i, i + 3).map((v) => v / s))
  const dot = (a, b) => a.reduce((r, x, i) => r + x * b[i], 0)
  for (const [i, row] of rows.entries()) {
    check(Math.abs(dot(row, row) - 1) < 1e-4)
    for (const other of rows.slice(0, i)) check(Math.abs(dot(row, other)) < 1e-4)
  }
  const [[a, b, c], [d, e, f], [g, h, i]] = rows
  check(a * (e * i - f * h) + b * (f * g - d * i) + c * (d * h - e * g) > 0)
  return m
}

function transform(a) {
  const m = numbers(a, 16)
  check(m[12] === 0 && m[13] === 0 && m[14] === 0 && m[15] === 1)
  const [a0, b, c, , d, e, f, , g, h, i] = m
  const det = a0 * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  check(det > 0.01 && det < 100 && Math.max(...[a0, b, c, d, e, f, g, h, i].map(Math.abs)) < 6)
  return m
}

function decode(src, Type) {
  check(typeof src === 'string' && src.length <= 6400000 && src.length % 4 === 0)
  const bytes = atob(src)
  check(bytes.length % Type.BYTES_PER_ELEMENT === 0)
  const raw = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) raw[i] = bytes.charCodeAt(i)
  return new Type(raw.buffer)
}

export function meshBuffers({ positions, indices, uv }) {
  const vertices = decode(positions, Float32Array)
  const faces = decode(indices, Uint32Array)
  const coords = decode(uv, Uint16Array)
  check(vertices.length >= 9 && vertices.length % 3 === 0 && vertices.length <= 1200000)
  check(
    faces.length >= 3 &&
      faces.length % 3 === 0 &&
      faces.length <= 1050000 &&
      coords.length === faces.length * 2,
  )
  check(vertices.every((x) => Number.isFinite(x) && Math.abs(x) < 100000))
  check(faces.every((x) => x < vertices.length / 3))
  return { vertices, faces, coords }
}

export function readSurveyMesh(data, validateJpeg) {
  const { version, positions, indices, uv, atlas, stats, warnings, alternatives, matrix } = data
  check(
    version === 2 &&
      stats &&
      Array.isArray(warnings) &&
      warnings.length <= 12 &&
      Array.isArray(alternatives) &&
      alternatives.length <= 3,
  )
  const bounds = numbers(data.bounds, 5)
  check(bounds.slice(2).every((n) => n > 0 && n <= 1000))
  const { faces } = meshBuffers(data)
  const detailed = stats.source === 'sitefold'
  const photos = finite(stats.photos, 6, detailed ? 400 : 120)
  const native = stats.source === 'realitykit' || detailed
  const used = finite(native ? stats.accepted : stats.cameras, 3, photos)
  check(Number.isInteger(photos) && Number.isInteger(used))
  return {
    version,
    positions,
    indices,
    uv,
    bounds,
    ...(detailed
      ? {
          detail: {
            ...readDetail(data.detail, used),
            fit: readFit(data.detail.fit),
            sections: readSections(data.detail.sections),
          },
        }
      : {}),
    atlas: validateJpeg(atlas, 4096),
    warnings: warnings.map((w) => {
      check(typeof w === 'string' && w.length <= 500)
      return w
    }),
    matrix: transform(matrix),
    alternatives: alternatives.map(transform),
    stats: {
      photos,
      triangles: faces.length / 3,
      ...(native
        ? { source: stats.source, accepted: used }
        : {
            cameras: used,
            points: finite(stats.points, 0, 1e8),
            voxel: finite(stats.voxel, 0.001, 100),
          }),
      residual: finite(stats.residual, 0, 1000),
      confidence: finite(stats.confidence, 0, 1),
    },
  }
}

export function surveyInput(floors) {
  return floors.map((f) => ({
    ...(f.rise ? { rise: f.rise } : {}),
    rooms: f.rooms.map(({ points, height, openings, kind }) => ({
      points: points.map(({ x, y }) => ({ x, y })),
      height,
      kind,
      openings: openings.map(({ edge, t, width, type }) => ({ edge, t, width, type })),
    })),
  }))
}

export function meshMismatch(mesh, floors) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    height = 0
  for (const f of floors) {
    height += f.rise || Math.max(0, ...f.rooms.map((r) => r.height)) || 2.7
    for (const r of f.rooms)
      for (const p of r.points) {
        left = Math.min(p.x, left)
        right = Math.max(p.x, right)
        top = Math.min(p.y, top)
        bottom = Math.max(p.y, bottom)
      }
  }
  return [left, top, right - left, bottom - top, height].some(
    (n, i) => Math.abs(n - mesh.bounds[i]) > 0.015,
  )
}
