import test from 'node:test'
import assert from 'node:assert/strict'
import { alignNativeMesh } from '../src/nativeAlignment.js'
import { meshMismatch } from '../src/surveyMesh.js'

const rectangle = [
  [0, 0],
  [10, 0],
  [10, 6],
  [0, 6],
]
const elbow = [
  [0, 0],
  [10, 0],
  [10, 3],
  [4, 3],
  [4, 7],
  [0, 7],
]
function room(poly, openings = []) {
  return { height: 3, openings, points: poly.map(([x, y]) => ({ x, y })) }
}
function surface(poly, { floor = true, noise = false, limit = poly.length } = {}) {
  const vertices = [],
    faces = [],
    coords = []
  function triangle(a, b, c, uv) {
    faces.push(vertices.length / 3, vertices.length / 3 + 1, vertices.length / 3 + 2)
    vertices.push(...a, ...b, ...c)
    coords.push(...(uv || [0, 0, 0, 0, 0, 0]))
  }
  for (let i = 0; i < limit; i++) {
    const [x, z] = poly[i],
      [u, v] = poly[(i + 1) % poly.length]
    const a = [x, 0, z],
      b = [u, 0, v],
      c = [u, 3, v],
      d = [x, 3, z]
    const max = 65535
    triangle(a, b, c, i === 2 ? [max, 0, 0, 0, 0, max] : null)
    triangle(a, c, d, i === 2 ? [max, 0, 0, max, max, max] : null)
  }
  if (floor) triangle([-40, 0, -40], [40, 0, 0], [0, 0, 40])
  if (noise)
    for (let i = 0; i < 80; i++) {
      const x = 18 + Math.sin(i) * 10,
        z = -12 + Math.cos(i) * 8
      triangle([x, 1, z], [x + 0.25, 2, z + 0.02], [x + 0.1, 2.1, z + 0.14])
    }
  return {
    vertices: new Float32Array(vertices),
    faces: new Uint32Array(faces),
    coords: new Uint16Array(coords),
  }
}
function moved(mesh, yaw, roll, scale) {
  const vertices = mesh.vertices.slice()
  for (let i = 0; i < vertices.length; i += 3) {
    const x = scale * (vertices[i] * Math.cos(yaw) - vertices[i + 2] * Math.sin(yaw))
    const y = scale * vertices[i + 1]
    const z = scale * (vertices[i] * Math.sin(yaw) + vertices[i + 2] * Math.cos(yaw))
    vertices[i] = x * Math.cos(roll) - y * Math.sin(roll) + 13
    vertices[i + 1] = x * Math.sin(roll) + y * Math.cos(roll) - 7
    vertices[i + 2] = z + 19
  }
  return { ...mesh, vertices }
}

function check(vertices, expected, tol = 0.03) {
  assert.equal(vertices.length, expected.length)
  vertices.forEach((v, i) =>
    assert.ok(
      Math.abs(v - expected[i]) < tol,
      'Vertex coordinate ' + i + ' missed by ' + (v - expected[i]),
    ),
  )
}

test('Native registration recovers metric scale, translation, yaw and tilt from irregular measured walls', () => {
  const floors = [{ rooms: [room(elbow)] }]
  const source = surface(elbow, { noise: true })
  for (const params of [
    [0.35, 0.04, 1.7],
    [2.43, -0.12, 0.36],
    [-1.85, 0.13, 4.2],
  ]) {
    const input = moved(source, ...params)
    const original = input.vertices.slice()
    const result = alignNativeMesh(input, floors)
    const mapped = input.vertices.map((_, i) => {
      const start = i - (i % 3),
        j = 4 * (i % 3)
      const m = result.fit
      return (
        m[j] * input.vertices[start] +
        m[j + 1] * input.vertices[start + 1] +
        m[j + 2] * input.vertices[start + 2] +
        m[j + 3]
      )
    })
    check(mapped, result.vertices, 0.00001)
    assert.deepEqual(input.vertices, original)
    check(result.vertices, source.vertices, 0.07)
    assert.deepEqual(result.alternatives, [])
    assert.deepEqual(result.warnings, [])
    assert.ok(result.confidence > 0.8)
    assert.ok(result.residual < 0.02)
    assert.equal(meshMismatch(result, floors), false)
  }
})

test('Ambiguous square plans offer three valid corrections with no mirroring', () => {
  const square = [
    [0, 0],
    [6, 0],
    [6, 6],
    [0, 6],
  ]
  const source = surface(square)
  const result = alignNativeMesh(moved(source, 0.25, 0, 1.5), [{ rooms: [room(square)] }])
  assert.equal(result.alternatives.length, 3)
  assert.match(result.warnings.join(' '), /orientations/)
  assert.ok(result.confidence < 0.8)
  const corners = new Set()
  const [x, y, z] = result.vertices
  for (const m of result.alternatives) {
    const a = Math.round(m[0] * x + m[1] * y + m[2] * z + m[3]),
      b = Math.round(m[8] * x + m[9] * y + m[10] * z + m[11])
    corners.add([a, b].join(','))
    assert.ok(Math.abs(m[0] * m[10] - m[2] * m[8] - 1) < 0.01)
  }
  assert.equal(corners.size, 3)
})

test('A partial set with two opposing sides must be reviewed, and two sides alone are rejected', () => {
  const floors = [{ rooms: [room(rectangle)] }]
  const result = alignNativeMesh(surface(rectangle, { limit: 3 }), floors)
  assert.match(result.warnings.join(' '), /Some exterior walls/)
  assert.ok(result.alternatives.length)
  assert.throws(() => alignNativeMesh(surface(rectangle, { limit: 2 }), floors), /opposing walls/)
  assert.throws(() => alignNativeMesh(surface(rectangle, { limit: 1 }), floors), /front and side/)
  assert.throws(() => alignNativeMesh(surface(rectangle, { limit: 0 }), floors), /vertical walls/)
  assert.throws(() => alignNativeMesh(surface(rectangle), []), /Scan the interior/)
  assert.throws(
    () =>
      alignNativeMesh(surface(rectangle), [
        {
          rooms: [
            room([
              [0, 0],
              [25, 0],
              [25, 4],
              [0, 4],
            ]),
          ],
        },
      ]),
    /do not match/,
  )
})

test('Per-corner UVs disambiguate a rectangular home using the measured front door', () => {
  const floors = [{ rooms: [room(rectangle, [{ type: 'door', edge: 2, t: 0.7, width: 1.2 }])] }]
  const source = surface(rectangle)
  const input = moved(source, 3.54, 0.06, 2.2)
  const ambiguous = alignNativeMesh(input, floors)
  assert.equal(ambiguous.alternatives.length, 1)
  const width = 400,
    height = 120,
    data = new Uint8ClampedArray(width * height * 4)
  for (let row = 36; row < 120; row++)
    for (let col = 96; col < 144; col++)
      data.fill(255, 4 * (row * width + col), 4 * (row * width + col + 1))
  const result = alignNativeMesh(input, floors, { width, height, data })
  check(result.vertices, source.vertices)
  assert.equal(result.alternatives.length, 0)
  assert.equal(result.warnings.length, 0)
})

test('No ground or window support leaves height marked for review', () => {
  const result = alignNativeMesh(surface(elbow, { floor: false }), [{ rooms: [room(elbow)] }])
  assert.match(result.warnings.join(' '), /Ground/)
})

test('Rotated two-storey plan keeps its origin and ignores partial shared walls', () => {
  const a = -0.823,
    c = Math.cos(a),
    s = Math.sin(a)
  const rotate = ([x, z]) => [c * x - s * z + 9, s * x + c * z - 4]
  const layouts = [
    [
      [0, 0],
      [4, 0],
      [4, 7],
      [0, 7],
    ],
    [
      [4, 0],
      [10, 0],
      [10, 3],
      [4, 3],
    ],
  ]
  const floors = [0, 1].map(() => ({
    rooms: layouts.map((poly) => ({ ...room(poly.map(rotate)), height: 1.5 })),
  }))
  const source = surface(elbow)
  const result = alignNativeMesh(moved(source, 1.485, -0.095, 0.4), floors)
  const expected = source.vertices.slice()
  for (let i = 0; i < expected.length; i += 3) {
    const [x, z] = rotate([expected[i], expected[i + 2]])
    expected[i] = x
    expected[i + 2] = z
  }
  check(result.vertices, expected)
  assert.equal(meshMismatch(result, floors), false)
  assert.deepEqual(result.warnings, [])
})

test('Matching footprints cannot silently collapse four storeys onto one', () => {
  const mesh = surface(elbow)
  for (let i = 1; i < mesh.vertices.length; i += 3) mesh.vertices[i] *= 4
  assert.throws(() => alignNativeMesh(mesh, [{ rooms: [room(elbow)] }]), /do not match/)
  const result = alignNativeMesh(
    mesh,
    Array.from({ length: 2 }, () => ({ rooms: [room(elbow)] })),
  )
  assert.match(result.warnings.join(' '), /storeys/)
})
