import { exteriorWalls } from './exteriorGeometry.js'
import { identity, meshBuffers, readDetail } from './surveyMesh.js'
import { validateJpeg } from './exterior.js'
import { alignNativeMesh } from './nativeAlignment.js'

function encode(array) {
  const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
  // Multiple of three bytes, so all but the last block have no padding.
  const chunks = []
  for (let i = 0; i < view.length; i += 24576)
    chunks.push(btoa(String.fromCharCode(...view.subarray(i, i + 24576))))
  return chunks.join('')
}

export function unpackReconstruction(bytes) {
  const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const { photos, skipped, atlas, warnings } = raw
  if (
    !Number.isInteger(photos) ||
    photos < 6 ||
    photos > (raw.detail ? 400 : 120) ||
    !Number.isInteger(skipped) ||
    skipped < 0 ||
    photos - skipped < 3 ||
    !Array.isArray(warnings) ||
    warnings.length > 6 ||
    !warnings.every((w) => typeof w === 'string' && w.length <= 500)
  )
    throw Error('Not enough usable photos. Include six or more overlapping views.')
  validateJpeg(atlas, 4096)
  const detail = raw.detail ? readDetail(raw.detail, photos - skipped) : null
  return { ...meshBuffers(raw), photos, skipped, atlas, warnings, detail }
}

function clearWallCores(vertices, floors) {
  // Index exposed wall segments by metre. The visible skin belongs just
  // outside the measured wall centreline, never across an internal partition.
  let base = 0
  const levels = floors.map((f) => {
    const cells = new Map()
    const walls = []
    const height = f.rise || Math.max(0, ...f.rooms.map((r) => r.height)) || 2.7
    for (const { a, b, n } of exteriorWalls(f.rooms)) {
      const length = Math.hypot(a.x - b.x, a.y - b.y)
      walls.push([a.x, a.y, n.x, n.y, length])
      const segment = { a, n, length }
      const count = Math.ceil(length * 2)
      for (let j = 0; j <= count; j++) {
        const x = Math.floor(a.x + ((b.x - a.x) * j) / count)
        const z = Math.floor(a.y + ((b.y - a.y) * j) / count)
        for (let l = x - 1; l <= x + 1; l++)
          for (let m = z - 1; m <= z + 1; m++) {
            const key = l * 300000 + m
            if (!cells.has(key)) cells.set(key, new Set())
            cells.get(key).add(segment)
          }
      }
    }
    const low = base
    base += height
    return { low, high: base, cells, walls }
  })
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i],
      y = vertices[i + 1],
      z = vertices[i + 2]
    const section = levels.find((s) => y >= s.low - 0.01 && y < s.high + 0.01)
    const nearby = section?.cells.get(Math.floor(x) * 300000 + Math.floor(z))
    if (!nearby) continue
    let best = Infinity,
      dx = 0,
      dz = 0
    for (const { a, n, length } of nearby) {
      const offset = (x - a.x) * n.x + (z - a.y) * n.y
      const t = (z - a.y) * n.x - (x - a.x) * n.y
      const gap = Math.max(0, -t, t - length)
      const distance = gap * gap + offset * offset
      if (gap > 0.08 || offset < -0.18 || offset > 0.085 || distance >= best) continue
      best = distance
      dx = n.x * (0.085 - offset)
      dz = n.y * (0.085 - offset)
    }
    vertices[i] += dx
    vertices[i + 2] += dz
  }
  // Freeze the same wall correction as the preview, even if a floor
  // changes between fitting and exporting the high-resolution archive.
  return levels.map(({ low, high, walls }) => ({ low, high, walls }))
}

// Reject distant context and ground triangles after the similarity fit.
// Compact in triangle order, preserving per-corner UV seams and winding.
export function cropSurface(vertices, faces, coords, bounds) {
  const [x, z, w, d, h] = bounds
  const margin = Math.max(2.5, Math.min(10, Math.max(w, d) * 0.24))
  const limit = h + Math.max(4, w, d)
  const map = new Int32Array(vertices.length / 3).fill(-1)
  const packed = new Float32Array(vertices.length)
  const index = new Uint32Array(faces.length)
  const uv = new Uint16Array(coords.length)
  let n = 0,
    v = 0
  for (let i = 0; i < faces.length; i += 3) {
    let high = -Infinity,
      low = Infinity,
      inside = true
    for (let k = i; k < i + 3; k++) {
      const j = 3 * faces[k]
      const a = vertices[j],
        b = vertices[j + 1],
        c = vertices[j + 2]
      if (
        a < x - margin ||
        a > x + w + margin ||
        c < z - margin ||
        c > z + d + margin ||
        b > limit ||
        b < -0.45
      ) {
        inside = false
        break
      }
      high = Math.max(high, b)
      low = Math.min(low, b)
    }
    if (!inside || high < 0.06 || (high < 0.22 && high - low < 0.035)) continue
    for (let k = i; k < i + 3; k++) {
      const id = faces[k]
      if (map[id] === -1) {
        map[id] = v
        for (let j = 0; j < 3; j++) packed[3 * v + j] = vertices[3 * id + j]
        v++
      }
      index[n] = map[id]
      uv[2 * n] = coords[2 * k]
      uv[2 * n + 1] = coords[2 * k + 1]
      n++
    }
  }
  if (!n)
    throw Error('No exterior remains near the measured walls. Check the building and floor heights.')
  return {
    vertices: packed.subarray(0, v * 3),
    faces: index.subarray(0, n),
    coords: uv.subarray(0, n * 2),
  }
}

export function fitReconstruction(input, floors, pixels) {
  const { photos, skipped } = input
  const fit = alignNativeMesh(input, floors, pixels)
  const surface = cropSurface(fit.vertices, input.faces, input.coords, fit.bounds)
  const sections = clearWallCores(surface.vertices, floors)
  const warnings = [...new Set([...input.warnings, ...fit.warnings])]
  if (skipped && !input.warnings.length)
    warnings.push('Some photos could not be used. Check the model for gaps.')
  if (fit.confidence < 0.8 && !fit.warnings.length)
    warnings.push('Verify the entrance and measured wall positions before merging.')
  if (surface.faces.length < input.faces.length * 0.35)
    warnings.push('Most triangles were outside the building. Check coverage and scale.')
  return {
    version: 2,
    positions: encode(surface.vertices),
    indices: encode(surface.faces),
    uv: encode(surface.coords),
    matrix: identity,
    ...(input.detail ? { detail: { ...input.detail, fit: fit.fit, sections } } : {}),
    alternatives: fit.alternatives,
    bounds: fit.bounds,
    warnings: warnings.slice(0, 12),
    stats: {
      source: input.detail ? 'sitefold' : 'realitykit',
      photos,
      accepted: photos - skipped,
      residual: fit.residual,
      confidence: fit.confidence,
    },
  }
}
