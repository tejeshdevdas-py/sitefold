import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDepthOrder, exportGaussians, importGaussians, meshGaussians } from '../src/twinData.js'

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const array = (value) => Buffer.from(value.buffer).toString('base64')

function standardRow() {
  const view = new DataView(new ArrayBuffer(32))
  for (const [j, value] of [2, -3, 5, 0.25, 0.5, 0.03125].entries()) view.setFloat32(j * 4, value, true)
  new Uint8Array(view.buffer).set([250, 11, 64, 190, 218, 128, 218, 128], 24)
  return view
}

test('reads conventional .splat records and exports usable .splat and Gaussian PLY', () => {
  const input = standardRow()
  const twin = importGaussians(input.buffer, 'Exterior.SPLAT')
  assert.deepEqual(twin.bounds.center, [2, -3, 5])
  assert.deepEqual([...twin.data.slice(4, 7)], [0.25, 0.5, 0.03125])
  assert.ok(Math.abs(twin.data[7] - Math.SQRT1_2) < 1e-6)
  assert.ok(Math.abs(twin.data[9] - Math.SQRT1_2) < 1e-6)
  assert.equal(twin.data[11], 0xfa0b40)

  const splat = new Uint8Array(exportGaussians(twin.data, 'splat'))
  assert.deepEqual(splat.subarray(0, 28), new Uint8Array(input.buffer, 0, 28))
  const quantized = importGaussians(splat.buffer, 'Exterior.splat')
  assert.deepEqual([...quantized.data], [...twin.data])
  const ply = exportGaussians(twin.data, 'ply')
  const prefix = Buffer.from(ply).toString('ascii')
  assert.ok(prefix.startsWith('ply\nformat binary_little_endian 1.0'))
  assert.match(prefix, /element vertex 1\n/)
  assert.match(prefix, /property float f_dc_0/)
  const offset = prefix.indexOf('end_header\n') + 'end_header\n'.length
  assert.equal(new DataView(ply).getFloat32(offset, true), 2)
  assert.ok(Math.abs(new DataView(ply).getFloat32(offset + 40, true) - Math.log(0.25)) < 1e-6)
  const reopened = importGaussians(ply, 'Exterior.ply')
  for (const [j, value] of twin.data.entries()) assert.ok(Math.abs(reopened.data[j] - value) < 1e-6)
})

test('loads trained Gaussian PLY even if fields are reordered and extra SH columns are present', () => {
  const fields = {
    x: 1,
    z: 3,
    y: 2,
    f_dc_2: 1,
    f_rest_0: 6,
    rot_2: 0,
    rot_3: 0,
    opacity: 0,
    scale_0: Math.log(0.2),
    scale_2: Math.log(0.5),
    scale_1: Math.log(0.4),
    rot_1: 0,
    rot_0: 1,
    f_dc_0: -2,
    f_dc_1: 0,
  }
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    'comment façade alternative',
    'element vertex 1',
    ...Object.keys(fields).map((field) => 'property float ' + field),
    'end_header',
    '',
  ].join('\r\n')
  const prefix = Buffer.from(header)
  const payload = Buffer.alloc(Object.keys(fields).length * 4)
  Object.values(fields).forEach((value, i) => payload.writeFloatLE(value, i * 4))
  const file = Uint8Array.from(Buffer.concat([prefix, payload])).buffer
  const result = importGaussians(file, 'Capture.ply')
  assert.deepEqual(result.bounds.center, [1, 2, 3])
  assert.equal(result.data[3], 0.5)
  assert.equal(result.data[11], 0x0080c7)
  assert.ok(Math.abs(result.data[5] - 0.4) < 1e-6)
})

test('rejects malformed, mislabeled and out-of-budget files', () => {
  assert.throws(() => importGaussians(new ArrayBuffer(0), 'bad.splat'), /nonempty/)
  assert.throws(() => importGaussians(new ArrayBuffer(33), 'partial.splat'), /partial/)
  assert.throws(() => importGaussians(new ArrayBuffer(600_001 * 32), 'huge.splat'), /600,000/)
  assert.throws(() => importGaussians(new ArrayBuffer(32), 'wrong.extension'), /Choose a/)
  const invalid = standardRow()
  invalid.setFloat32(12, -0.5, true)
  assert.throws(() => importGaussians(invalid.buffer, 'negative.splat'), /scale/)
  invalid.setFloat32(12, 0.5, true)
  invalid.setFloat32(0, NaN, true)
  assert.throws(() => importGaussians(invalid.buffer, 'nan.splat'), /position/)
  invalid.setFloat32(0, 1, true)
  invalid.setUint32(28, 0x80808080, true)
  assert.throws(() => importGaussians(invalid.buffer, 'quaternion.splat'), /rotation/)
  invalid.setUint8(28, 255)
  invalid.setUint8(27, 0)
  assert.throws(() => importGaussians(invalid.buffer, 'transparent.splat'), /no visible/)
  const binary = exportGaussians(importGaussians(standardRow().buffer, 'in.splat').data, 'ply')
  assert.throws(() => importGaussians(binary.slice(0, -1), 'partial.ply'), /incomplete/)
  const ascii = new TextEncoder().encode('ply\nformat ascii 1.0\nelement vertex 1\nend_header\n')
  assert.throws(() => importGaussians(ascii.buffer, 'ascii.ply'), /little-endian/)
})

test('depth order resolves close overlaps, changes with the camera, and filters invisible rows', () => {
  const data = Float32Array.from([
    0, 0, -3.001, 1, 1, 1, 1, 1, 0, 0, 0, 0xff0000, 0, 0, -3, 1, 1, 1, 1, 1, 0, 0, 0, 0x0000ff, 0, 0,
    -9, 0, 1, 1, 1, 1, 0, 0, 0, 0xffffff, 0, 0, 3, 1, 1, 1, 1, 1, 0, 0, 0, 0x00ff00, 0, 0, -18, 1, 1, 1,
    1, 1, 0, 0, 0, 0x000000,
  ])
  const order = createDepthOrder(data)
  assert.deepEqual([...order(identity, 0.03, 10)], [0, 1])
  const reverse = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, -6, 1]
  assert.deepEqual([...order(reverse, 0.03, 10)], [3, 1, 0])
})

test('mesh conversion samples the fitted surface, uses face UVs, and flattens the Gaussian along its normal', () => {
  const mesh = {
    positions: array(new Float32Array([0, 0, 0, 2, 0, 0, 0, 4, 0])),
    indices: array(new Uint32Array([0, 1, 2])),
    uv: array(new Uint16Array([0, 65535, 0, 65535, 0, 65535])),
    matrix: [1, 0, 0, 5, 0, 0, -1, 7, 0, 1, 0, 9, 0, 0, 0, 1],
  }
  const pixel = { width: 1, height: 2, data: Uint8ClampedArray.of(220, 37, 89, 255, 0, 0, 255, 255) }
  const { data } = meshGaussians(mesh, pixel, 20)
  assert.equal(data.length, 20 * 12)
  for (let i = 0; i < data.length; i += 12) {
    const [x, y, z, , s0, s1, s2, w, qx, qy, qz, rgb] = data.subarray(i, i + 12)
    assert.equal(y, 7)
    assert.ok(x > 5 && z > 9 && (x - 5) / 2 + (z - 9) / 4 < 1)
    assert.equal(s0, s1)
    assert.ok(s2 < s0 / 4)
    assert.ok(Math.abs(2 * (qy * qz - w * qx)) > 0.999)
    assert.equal(rgb, 0xdc2559)
  }
  assert.throws(
    () =>
      meshGaussians(
        {
          ...mesh,
          indices: array(new Uint32Array([0, 0, 0])),
        },
        pixel,
        20,
      ),
    /no usable surface/,
  )
})
