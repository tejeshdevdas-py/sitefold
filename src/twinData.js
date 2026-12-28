import { meshBuffers } from './surveyMesh.js'

// One row is three RGBA texels: position and alpha, scale and quaternion w,
// then quaternion x/y/z and an exact packed RGB value.
export const SPLAT_STRIDE = 12
export const MAX_SPLATS = 600_000
export const MAX_SPLAT_BYTES = 160 * 1024 * 1024
const SPLAT_BYTES = 32
const SH_DC = 0.28209479177387814
const SH_LINEAR = 0.4886025119029199
const byte = (value) => Math.round(Math.min(1, Math.max(0, value)) * 255)
const pack = (r, g, b) => r * 65536 + g * 256 + b

export function cloudBounds(data) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  let visible = 0,
    maxScale = 0
  for (let i = 0; i < data.length; i += SPLAT_STRIDE) {
    if (data[i + 3] < 1 / 255) continue
    visible++
    maxScale = Math.max(maxScale, data[i + 4], data[i + 5], data[i + 6])
    for (let axis = 0; axis < 3; axis++) {
      const value = data[i + axis]
      min[axis] = Math.min(min[axis], value)
      max[axis] = Math.max(max[axis], value)
    }
  }
  if (!visible) throw Error('This file has no visible Gaussians.')
  const center = min.map((v, i) => (v + max[i]) / 2)
  const extent = max.map((v, i) => v - min[i])
  const span = Math.hypot(...extent)
  return { min, max, center, radius: Math.max(0.1, span / 2, visible <= 4 ? 3 * maxScale : 0) }
}

function allocate(count) {
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_SPLATS)
    throw Error('Choose a file with between 1 and 600,000 Gaussians.')
  return new Float32Array(count * SPLAT_STRIDE)
}

function validateRow(data, i) {
  for (let j = 0; j < 3; j++) {
    const position = data[i + j],
      scale = data[i + 4 + j]
    if (!Number.isFinite(position) || Math.abs(position) > 1e6 || !(scale > 0 && scale <= 1e5))
      throw Error('Invalid Gaussian position or scale.')
  }
  const norm = Math.hypot(data[i + 7], data[i + 8], data[i + 9], data[i + 10])
  if (!Number.isFinite(norm) || norm < 1e-8) throw Error('Invalid Gaussian rotation.')
  for (let q = 7; q <= 10; q++) data[i + q] /= norm
}

const readType = {
  char: ['getInt8', 1],
  int8: ['getInt8', 1],
  uchar: ['getUint8', 1],
  uint8: ['getUint8', 1],
  short: ['getInt16', 2],
  int16: ['getInt16', 2],
  ushort: ['getUint16', 2],
  uint16: ['getUint16', 2],
  int: ['getInt32', 4],
  int32: ['getInt32', 4],
  uint: ['getUint32', 4],
  uint32: ['getUint32', 4],
  float: ['getFloat32', 4],
  float32: ['getFloat32', 4],
  double: ['getFloat64', 8],
  float64: ['getFloat64', 8],
}

function readPly(buffer) {
  const header = new TextDecoder().decode(
    new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 64 * 1024)),
  )
  const end = /(?:^|\n)end_header\r?\n/.exec(header)
  if ((!header.startsWith('ply\n') && !header.startsWith('ply\r\n')) || !end)
    throw Error('Invalid PLY header.')
  const lines = header.slice(0, end.index).split(/\r?\n/)
  if (lines[1] !== 'format binary_little_endian 1.0')
    throw Error('Choose an uncompressed binary little-endian Gaussian PLY.')
  const elements = lines.filter((line) => line.startsWith('element '))
  if (elements.length !== 1 || !/^element vertex \d+$/.test(elements[0]))
    throw Error('Choose an uncompressed Gaussian PLY with a vertex element.')
  const data = allocate(Number(elements[0].split(' ')[2]))
  const properties = new Map()
  let rowBytes = 0
  for (const line of lines.slice(lines.indexOf(elements[0]) + 1)) {
    if (!line.startsWith('property ')) continue
    const [, type, name, extra] = line.trim().split(/\s+/)
    if (
      !Object.hasOwn(readType, type) ||
      !name ||
      extra ||
      properties.has(name) ||
      properties.size >= 256
    )
      throw Error('Invalid PLY vertex properties.')
    const [method, size] = readType[type]
    properties.set(name, { method, offset: rowBytes })
    rowBytes += size
  }
  const names = [
    'x',
    'y',
    'z',
    'opacity',
    'scale_0',
    'scale_1',
    'scale_2',
    'rot_0',
    'rot_1',
    'rot_2',
    'rot_3',
    'f_dc_0',
    'f_dc_1',
    'f_dc_2',
  ]
  const columns = names.map((name) => properties.get(name))
  if (columns.some((column) => !column))
    throw Error('This PLY is missing Gaussian rotation, scale, opacity or color properties.')
  // Header comments can contain UTF-8. Measure the encoded prefix, not its character count.
  const start = new TextEncoder().encode(header.slice(0, end.index + end[0].length)).length
  if (start + (data.length / SPLAT_STRIDE) * rowBytes !== buffer.byteLength)
    throw Error('The PLY vertex data is incomplete or has unexpected extra bytes.')
  const view = new DataView(buffer)
  const rgb = new Uint8Array(3)
  const channelCount = [...properties.keys()].filter((name) => /^f_rest_\d+$/.test(name)).length / 3
  const sh = [3, 8, 15].includes(channelCount)
    ? new Float32Array((data.length / SPLAT_STRIDE) * 9)
    : null
  for (let row = start, i = 0; i < data.length; i += SPLAT_STRIDE, row += rowBytes) {
    for (let j = 0; j < 11; j++) {
      const { method, offset } = columns[j]
      const value = view[method](row + offset, true)
      if (!Number.isFinite(value)) throw Error('The PLY contains an invalid Gaussian value.')
      data[i + j] = j === 3 ? 1 / (1 + Math.exp(-value)) : j >= 4 && j <= 6 ? Math.exp(value) : value
    }
    for (let j = 0; j < 3; j++) {
      const { method, offset } = columns[11 + j]
      const value = view[method](row + offset, true)
      if (!Number.isFinite(value)) throw Error('The PLY contains an invalid color.')
      rgb[j] = byte(0.5 + SH_DC * value)
      if (sh)
        for (let k = 0; k < 3; k++) {
          const col = properties.get('f_rest_' + (j * channelCount + [2, 0, 1][k]))
          if (!col) throw Error('Missing directional color coefficient.')
          const x = view[col.method](row + col.offset, true)
          if (!Number.isFinite(x) || Math.abs(x) > 1e4) throw Error('Invalid directional color.')
          sh[(i / SPLAT_STRIDE) * 9 + j * 3 + k] = x * SH_LINEAR * (k === 2 ? 1 : -1)
        }
    }
    data[i + 11] = pack(rgb[0], rgb[1], rgb[2])
    validateRow(data, i)
  }
  return { data, sh }
}

export function importGaussians(buffer, name) {
  if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength || buffer.byteLength > MAX_SPLAT_BYTES)
    throw Error('Choose a nonempty Gaussian file under 160 MB.')
  const ext = name.toLowerCase().split('.').pop()
  let data, sh
  if (ext === 'ply') ({ data, sh } = readPly(buffer))
  else if (ext === 'splat') {
    if (buffer.byteLength % SPLAT_BYTES) throw Error('The .splat file has a partial Gaussian record.')
    data = allocate(buffer.byteLength / SPLAT_BYTES)
    const view = new DataView(buffer)
    for (let row = 0, i = 0; i < data.length; i += SPLAT_STRIDE, row += SPLAT_BYTES) {
      for (let j = 0; j < 3; j++) {
        data[i + j] = view.getFloat32(row + j * 4, true)
        data[i + 4 + j] = view.getFloat32(row + 12 + j * 4, true)
      }
      data[i + 3] = view.getUint8(row + 27) / 255
      data[i + 11] = pack(view.getUint8(row + 24), view.getUint8(row + 25), view.getUint8(row + 26))
      for (let q = 0; q < 4; q++) data[i + 7 + q] = (view.getUint8(row + 28 + q) - 128) / 128
      validateRow(data, i)
    }
  } else throw Error('Choose a .splat or Gaussian PLY file.')
  return { data, ...(sh && { sh }), bounds: cloudBounds(data), name, kind: 'import' }
}

export function exportGaussians(data, format, sh) {
  const count = data.length / SPLAT_STRIDE
  if (format === 'splat') {
    const buffer = new ArrayBuffer(count * SPLAT_BYTES)
    const view = new DataView(buffer)
    for (let row = 0, i = 0; i < data.length; i += SPLAT_STRIDE, row += SPLAT_BYTES) {
      for (let j = 0; j < 3; j++) {
        view.setFloat32(row + j * 4, data[i + j], true)
        view.setFloat32(row + 12 + j * 4, data[i + 4 + j], true)
      }
      const rgb = data[i + 11]
      view.setUint8(row + 24, rgb >>> 16)
      view.setUint8(row + 25, (rgb >>> 8) & 255)
      view.setUint8(row + 26, rgb & 255)
      view.setUint8(row + 27, byte(data[i + 3]))
      for (let q = 0; q < 4; q++)
        view.setUint8(row + 28 + q, Math.min(255, Math.max(0, Math.round(data[i + 7 + q] * 128 + 128))))
    }
    return buffer
  }
  if (format !== 'ply') throw Error('Choose a supported Gaussian export format.')
  if (sh && sh.length !== count * 9) throw Error('Invalid directional colors.')
  const fields = [
    'x',
    'y',
    'z',
    'nx',
    'ny',
    'nz',
    'f_dc_0',
    'f_dc_1',
    'f_dc_2',
    ...(sh ? Array.from({ length: 9 }, (_, i) => 'f_rest_' + i) : []),
    'opacity',
    'scale_0',
    'scale_1',
    'scale_2',
    'rot_0',
    'rot_1',
    'rot_2',
    'rot_3',
  ]
  const header = new TextEncoder().encode(
    'ply\nformat binary_little_endian 1.0\n' +
      (sh
        ? 'comment Sitefold degree 1 spherical harmonics\nelement vertex '
        : 'comment Sitefold static Gaussian colors\nelement vertex ') +
      count +
      '\n' +
      fields.map((name) => 'property float ' + name).join('\n') +
      '\nend_header\n',
  )
  const rowBytes = fields.length * 4
  const buffer = new ArrayBuffer(header.length + count * rowBytes)
  new Uint8Array(buffer).set(header)
  const view = new DataView(buffer)
  for (let row = header.length, i = 0; i < data.length; i += SPLAT_STRIDE, row += rowBytes) {
    const rgb = data[i + 11]
    const alpha = Math.min(1 - 1e-7, Math.max(1e-7, data[i + 3]))
    const values = [
      data[i],
      data[i + 1],
      data[i + 2],
      0,
      0,
      0,
      ((rgb >>> 16) / 255 - 0.5) / SH_DC,
      (((rgb >>> 8) & 255) / 255 - 0.5) / SH_DC,
      ((rgb & 255) / 255 - 0.5) / SH_DC,
      ...(sh
        ? Array.from({ length: 9 }, (_, j) => {
            const k = j % 3
            return (sh[(i / SPLAT_STRIDE) * 9 + j - k + [1, 2, 0][k]] * (k === 1 ? 1 : -1)) / SH_LINEAR
          })
        : []),
      Math.log(alpha / (1 - alpha)),
      Math.log(data[i + 4]),
      Math.log(data[i + 5]),
      Math.log(data[i + 6]),
      data[i + 7],
      data[i + 8],
      data[i + 9],
      data[i + 10],
    ]
    for (let j = 0; j < values.length; j++) view.setFloat32(row + j * 4, values[j], true)
  }
  return buffer
}

function atlasColor(atlas, u, v) {
  if (!atlas) return 0xcac5bb
  const { width, height, data } = atlas
  // The atlas uses UV's bottom-left origin. ImageData has a top-left origin.
  const x = Math.max(0, Math.min(width - 1, (u / 65535) * width - 0.5))
  const y = Math.max(0, Math.min(height - 1, (1 - v / 65535) * height - 0.5))
  const col = Math.floor(x),
    row = Math.floor(y)
  const sx = x - col,
    sy = y - row
  const a = (row * width + col) * 4
  const b = a + (col + 1 < width ? 4 : 0)
  const c = a + (row + 1 < height ? width * 4 : 0)
  const d = c + b - a
  const sample = (j) =>
    Math.round(
      (data[a + j] * (1 - sx) + data[b + j] * sx) * (1 - sy) +
        (data[c + j] * (1 - sx) + data[d + j] * sx) * sy,
    )
  return pack(sample(0), sample(1), sample(2))
}

export function meshGaussians(mesh, atlas, budget = 120_000) {
  if (!Number.isInteger(budget) || budget < 1 || budget > MAX_SPLATS)
    throw Error('Invalid Gaussian sample count.')
  const { vertices, faces, coords } = meshBuffers(mesh)
  const m = mesh.matrix
  const positions = new Float32Array(vertices.length)
  for (let i = 0; i < positions.length; i += 3) {
    const x = vertices[i],
      y = vertices[i + 1],
      z = vertices[i + 2]
    for (let axis = 0; axis < 3; axis++) {
      const j = axis * 4
      positions[i + axis] = m[j] * x + m[j + 1] * y + m[j + 2] * z + m[j + 3]
    }
  }
  const areas = new Float64Array(faces.length / 3)
  const normals = new Float32Array(faces.length)
  let total = 0
  for (let t = 0; t < faces.length; t += 3) {
    const a = faces[t] * 3,
      b = faces[t + 1] * 3,
      c = faces[t + 2] * 3
    const ux = positions[b] - positions[a],
      uy = positions[b + 1] - positions[a + 1],
      uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a],
      vy = positions[c + 1] - positions[a + 1],
      vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    const norm = Math.hypot(nx, ny, nz)
    if (norm < 1e-10) continue
    normals[t] = nx / norm
    normals[t + 1] = ny / norm
    normals[t + 2] = nz / norm
    areas[t / 3] = norm / 2
    total += areas[t / 3]
  }
  if (!Number.isFinite(total) || total < 1e-9) throw Error('The photo mesh has no usable surface.')
  const count = Math.min(budget, Math.max(2_000, faces.length))
  const data = allocate(count)
  const cell = total / count
  const radius = Math.sqrt(cell) * 0.68
  let face = 0,
    surface = areas[0]
  let seed = 2670481
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let j = 0; j < count; j++) {
    while (face + 1 < areas.length && surface <= (j + 0.5) * cell) surface += areas[++face]
    const t = face * 3,
      i = j * SPLAT_STRIDE
    const a = faces[t] * 3,
      b = faces[t + 1] * 3,
      c = faces[t + 2] * 3
    const root = Math.sqrt(random())
    const w0 = 1 - root,
      w1 = root * random(),
      w2 = root - w1
    for (let k = 0; k < 3; k++)
      data[i + k] = positions[a + k] * w0 + positions[b + k] * w1 + positions[c + k] * w2
    data[i + 3] = 0.94
    data[i + 4] = data[i + 5] = radius
    data[i + 6] = radius * 0.12
    const nz = normals[t + 2]
    // Quaternion taking the thin local Z axis to the world-space face normal.
    const flip = nz < 0 ? -1 : 1
    const w = Math.sqrt((1 + flip * nz) / 2)
    data[i + 7] = w
    data[i + 8] = (-flip * normals[t + 1]) / (2 * w)
    data[i + 9] = (flip * normals[t]) / (2 * w)
    data[i + 11] = atlasColor(
      atlas,
      coords[t * 2] * w0 + coords[t * 2 + 2] * w1 + coords[t * 2 + 4] * w2,
      coords[t * 2 + 1] * w0 + coords[t * 2 + 3] * w1 + coords[t * 2 + 5] * w2,
    )
  }
  return { data, bounds: cloudBounds(data), kind: 'mesh' }
}

export function createDepthOrder(data) {
  const count = data.length / SPLAT_STRIDE
  const keys = new Uint32Array(count)
  const input = new Uint32Array(count),
    scratch = new Uint32Array(count)
  const buckets = new Uint32Array(256)
  const number = new Float32Array(1)
  const bits = new Uint32Array(number.buffer)
  // Visible depths are positive. Their float bits already preserve numeric order.
  return (view, near, far) => {
    let length = 0
    for (let i = 0, j = 0; j < data.length; i++, j += SPLAT_STRIDE) {
      const depth = -(view[2] * data[j] + view[6] * data[j + 1] + view[10] * data[j + 2] + view[14])
      if (depth <= near || depth >= far || data[j + 3] < 1 / 255) continue
      number[0] = depth
      keys[i] = ~bits[0]
      input[length++] = i
    }
    let from = input,
      to = scratch
    for (let shift = 0; shift < 32; shift += 8) {
      buckets.fill(0)
      for (let i = 0; i < length; i++) buckets[(keys[from[i]] >>> shift) & 255]++
      let start = 0
      for (let i = 0; i < 256; i++) {
        const size = buckets[i]
        buckets[i] = start
        start += size
      }
      for (let i = 0; i < length; i++) {
        const id = from[i]
        to[buckets[(keys[id] >>> shift) & 255]++] = id
      }
      const previous = from
      from = to
      to = previous
    }
    return input.subarray(0, length)
  }
}
