import test from 'node:test'
import assert from 'node:assert/strict'
import {
  detectElevation,
  measureElevation,
  rectifyElevation,
  validElevation,
} from '../src/photoSurvey.js'

import { inside, pt, rect } from '../src/geometry.js'

const project = (x, y) =>
  pt(
    (0.16 + 0.76 * x - 0.034 * y) / (1 + 0.12 * x - 0.08 * y),
    (0.37 - 0.026 * x + 0.42 * y) / (1 + 0.12 * x - 0.08 * y),
  )
const frontal = (x, y) => pt(0.13 + 0.74 * x, 0.36 + 0.48 * y)
function elevation(kind, f = project) {
  const quad = rect(0, 0, 1, 1).map(({ x, y }) => f(x, y))
  const l = kind === 'gable' ? 0.45 : kind === 'hip' ? 0.2 : kind === 'slope' ? 0.06 : 0
  const r = kind === 'gable' ? l : 1 - l
  const rise = kind === 'flat' ? 0 : 0.48
  const ridge = [f(l, -rise), f(r, -rise)]
  return { quad, ridge }
}
function scene(
  kind,
  {
    f = project,
    width = 480,
    height = 320,
    sky = [115, 185, 235],
    ground = [74, 132, 65],
    clutter = true,
    noise = 0,
    wall = [206, 166, 135],
    roof = [74, 58, 50],
  } = {},
) {
  const { quad, ridge } = elevation(kind, f)
  const cap = [...ridge, quad[1], quad[0]]
  const openings = []
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 2; j++) {
      openings.push(rect(0.08 + i * 0.23, 0.09 + j * 0.48, 0.14, 0.28).map(({ x, y }) => f(x, y)))
    }
  const data = new Uint8ClampedArray(width * height * 4)
  let k = 0,
    seed = 235
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = pt((x + 0.5) / width, (y + 0.5) / height)
      let rgb = p.y > 0.75 ? ground : sky
      if (inside(p, quad)) rgb = clutter && openings.some((s) => inside(p, s)) ? [43, 54, 78] : wall
      else if (inside(p, cap)) rgb = kind === 'gable' ? wall : roof
      if (clutter && p.x > 0.628 && p.x < 0.668 && p.y > 0.11 && p.y < 0.34) rgb = [70, 60, 55]
      if (clutter && Math.hypot((p.x - 0.035) * 2, p.y - 0.58) < 0.14) rgb = [31, 67, 48]
      seed = (seed * 1664525 + 1013904223) >>> 0
      const shade = noise * (seed / 4294967296 - 0.5)
      for (const c of rgb) data[k++] = c + shade
      data[k++] = 255
    }
  return { width, height, data }
}
const near = (a, b, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) < tolerance, a + ' should be within ' + tolerance + ' of ' + b)

test('Measured roof rise and ridge positions are independent of projective skew', () => {
  for (const f of [frontal, project]) {
    const { rise, span, center } = measureElevation(elevation('hip', f))
    near(rise, 0.48)
    near(span, 0.6)
    near(center, 0.5)
    const gable = measureElevation(elevation('gable', f))
    near(gable.span, 0)
    near(gable.center, 0.45)
    const flat = measureElevation(elevation('flat', f))
    near(flat.rise, 0)
  }
})

test('Out-of-frame, inverted, degenerate and crossed handles stay out of the texture sampler', () => {
  const { quad, ridge } = elevation('hip')
  const [a, b, c, d] = quad
  const img = scene('flat', { width: 20, height: 20 })
  for (const bad of [
    null,
    {},
    { quad, ridge: null },
    { quad: [a, d, c, b], ridge },
    { quad: [a, b, d, c], ridge },
    { quad: [a, a, c, d], ridge },
    { quad: [a, b, c, pt(Infinity, 1)], ridge },
    { quad, ridge: [...ridge].reverse() },
    { quad, ridge: [pt(0.5, 0.8), pt(0.5, 0.8)] },
    { quad, ridge: [pt(-0.1, 0.2), ridge[1]] },
  ]) {
    assert.equal(validElevation(bad), false)
    assert.throws(() => rectifyElevation(img, bad))
  }
  assert.throws(() => detectElevation({ width: 8, height: 8, data: new Uint8ClampedArray(14) }), /RGBA/)
})

test('Wall pixels keep their orientation through an exact crop and respect model aspect on resize', () => {
  const width = 40,
    height = 48
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : (i * 17) % 256,
  )
  const quad = rect(0.25, 0.25, 0.5, 0.5)
  const shape = { quad, ridge: quad.slice(0, 2) }
  const { wall, roof, gable } = rectifyElevation({ width, height, data }, shape)
  assert.equal(roof, null)
  assert.equal(gable, null)
  assert.equal(wall.width, 20)
  assert.equal(wall.height, 24)
  for (let row = 0; row < 24; row++) {
    const start = 4 * ((row + 12) * width + 10)
    assert.deepEqual(wall.data.slice(80 * row, 80 * row + 80), data.slice(start, start + 80))
  }
  const crop = rectifyElevation({ width, height, data }, shape, { aspect: 2, maxSize: 30 }).wall
  assert.deepEqual([crop.width, crop.height], [30, 15])
})

for (const kind of ['flat', 'gable', 'hip', 'slope'])
  test(
    'Detect ' + kind + ' elevation through window rows, noise and a partial chimney obstruction',
    () => {
      for (const [f, sky, noise] of [
        [frontal, [115, 185, 235], 14],
        [project, [248, 248, 248], 24],
        [project, [167, 171, 174], 10],
      ]) {
        const source = scene(kind, { f, sky, noise })
        const expected = elevation(kind, f)
        const detected = detectElevation(source, { aspect: 2.28 })
        assert.equal(validElevation(detected), true)
        assert.ok(detected.confidence > 0.45 && detected.confidence <= 1)
        for (const k of ['quad', 'ridge'])
          for (const [i, p] of detected[k].entries()) {
            near(p.x, expected[k][i].x, 0.025)
            near(p.y, expected[k][i].y, 0.025)
          }
        const { rise, span } = measureElevation(detected)
        near(rise, kind === 'flat' ? 0 : 0.48, 0.05)
        near(span, measureElevation(expected).span, 0.06)
      }
    },
  )

test('A measured wall aspect separates a full-width roof slope from an uninterrupted facade', () => {
  const [a, b] = [frontal(0, -0.48), frontal(1, -0.48)]
  const source = scene('slope', { f: frontal, clutter: false })
  const body = frontal(0, 0)
  for (let i = 0; i < source.width * source.height; i++) {
    const x = ((i % source.width) + 0.5) / source.width,
      y = (Math.floor(i / source.width) + 0.5) / source.height
    if (x > a.x && x < b.x && y > a.y && y < body.y) source.data.set([74, 58, 50, 255], i * 4)
  }
  const shape = measureElevation(detectElevation(source, { aspect: 2.28 }))
  near(shape.rise, 0.48, 0.04)
  near(shape.span, 1, 0.04)
})

test('Pitched roof and gable texture UVs sample the intended face without sky or grass', () => {
  for (const kind of ['slope', 'hip', 'gable']) {
    const source = scene(kind, { clutter: false })
    const shape = elevation(kind)
    const { roof, gable } = rectifyElevation(source, shape, { maxSize: 192 })
    const patch = kind === 'gable' ? gable : roof
    assert.equal(kind === 'gable' ? roof : gable, null)
    const expected = kind === 'gable' ? [206, 166, 135] : [74, 58, 50]
    assert.equal(patch.width, 192)
    assert.ok(patch.height > 12)
    for (let i = 0; i < patch.data.length; i += 4) {
      for (let j = 0; j < 3; j++) near(patch.data[i + j], expected[j], 2)
      assert.equal(patch.data[i + 3], 255)
    }
  }
})

test('A blank sky, a distant horizon or a tiny input gives an editable low-confidence result', () => {
  for (const [width, height] of [
    [1, 1],
    [32, 50],
    [400, 260],
  ]) {
    const data = new Uint8ClampedArray(width * height * 4).fill(255)
    for (let y = Math.floor(height * 0.75); y < height; y++)
      data.fill(125, 4 * width * y, 4 * width * (y + 1))
    const detected = detectElevation({ width, height, data }, { aspect: 2.1 })
    assert.equal(detected.confidence, 0)
    assert.equal(validElevation(detected), true)
    near(measureElevation(detected).rise, 0)
  }
})
