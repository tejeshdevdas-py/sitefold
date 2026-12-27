import test from 'node:test'
import assert from 'node:assert/strict'
import { alderHouse } from '../src/exteriorExample.js'
import { readProject, newFloor } from '../src/model.js'
import { transformFloor } from '../src/stairAlignment.js'
import {
  exteriorFrame,
  facadeBearing,
  fitRoof,
  readExterior,
  validateJpeg,
  withoutTextures,
} from '../src/exterior.js'
import { assignElevations, facadeTargets } from '../src/facadeMatch.js'
import { rect } from '../src/geometry.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
test('oriented survey frame follows the entrance and project elevations', () => {
  const source = readProject(alderHouse())
  for (const turn of [-173, -96, -52, 0, 45, 87, 135, 166]) {
    const floors = source.floors.map((f) => transformFloor(f, { turn, dx: 8.75, dy: -12 }))
    near(facadeBearing(floors), turn)
    const frame = exteriorFrame(floors, turn)
    near(frame.w, 12.8)
    near(frame.d, 8)
    near(frame.height, 5.6)
    const targets = facadeTargets(floors, turn)
    assert.deepEqual(
      Object.values(targets).map((x) => x.length),
      [6, 4, 6, 4],
    )
    const [door] = targets.front.filter((x) => x.door)
    near(door.x + door.w / 2, 0.5)
    near(door.y + door.h, 1)
  }
  const [a, b] = source.floors
  near(exteriorFrame([a, newFloor('Empty'), b, newFloor('Top')]).height, 8.3)
  assert.equal(exteriorFrame([]).height, 0)
})
test('roof fit favours coplanar gable evidence and reconciles partial coverage', () => {
  const f = { w: 12, d: 8, height: 6 }
  const end = { rise: 0.5, span: 0 }
  const broad = { rise: 0.33, span: 0.9 }
  const a = fitRoof(f, { front: broad, back: broad, right: end, left: { rise: 0.52, span: 0.02 } })
  assert.equal(a.roof.axis, 'x')
  assert.equal(a.roof.type, 'gable')
  near(a.roof.rise, 3.06)
  const b = fitRoof(f, { front: end, left: broad })
  assert.equal(b.roof.axis, 'y')
  near(b.roof.rise, 3)
  const c = fitRoof(f, { left: { rise: 0.32, span: 0.45 }, right: { rise: 0.37, span: 0.55 } })
  assert.equal(c.roof.type, 'hip')
  near(c.roof.hip, 0.25)
  assert.ok(c.warning.length)
  const flat = fitRoof(f, { back: { rise: 0, span: 1 } })
  assert.equal(flat.roof.type, 'flat')
  near(flat.roof.rise, 0)
  assert.ok(fitRoof(f, { front: end, back: { ...end, rise: 1 } }).warning.length)
})
test('batch assignments respect labels and keep identical sides provisional', () => {
  const f = alderHouse().floors
  const shot = (name, aspect) => ({
    name,
    width: aspect * 100,
    height: 100,
    quad: rect(0.1, 0.1, 0.8, 0.8),
  })
  const matches = assignElevations(
    [shot('rear.JPG', 2), shot('home_left.png', 1), shot('view-front.jpg', 2), shot('right.png', 1)],
    f,
    0,
  )
  assert.deepEqual(
    matches.map((m) => m.side),
    ['back', 'left', 'front', 'right'],
  )
  assert.ok(!matches.some((m) => m.uncertain))
  const [narrow, wide] = assignElevations([shot('1.jpg', 1.45), shot('2.jpg', 2.2)], f, 0)
  assert.ok(['left', 'right'].includes(narrow.side))
  assert.ok(['front', 'back'].includes(wide.side))
  assert.ok(wide.uncertain && narrow.uncertain)
  assert.throws(() => assignElevations([shot('1.jpg', 1), shot('2.jpg', 1)], f, 0, ['front']))
})
test('a measured entrance disambiguates anonymous front and back photographs', () => {
  const floors = alderHouse().floors,
    plan = facadeTargets(floors, 0)
  const shot = (side) => {
    const width = 320,
      height = 140,
      data = new Uint8ClampedArray(width * height * 4).fill(230)
    for (const a of plan[side])
      for (let row = Math.ceil(a.y * height); row < (a.y + a.h) * height; row++) {
        const k = 4 * (row * width + Math.ceil(a.x * width))
        data.fill(25, k, k + 4 * Math.floor(a.w * width))
      }
    return { width, height, quad: rect(0.1, 0.1, 0.8, 0.8), preview: { width, height, data } }
  }
  const matches = assignElevations([shot('back'), shot('front')], floors, 0)
  assert.deepEqual(
    matches.map((m) => m.side),
    ['back', 'front'],
  )
})
test('reject remote, malformed and oversized exterior maps before decoding', () => {
  const jpeg = (w, h) =>
    'data:image/jpeg;base64,' +
    Buffer.from([
      255,
      216,
      255,
      192,
      0,
      11,
      8,
      h >> 8,
      h & 255,
      w >> 8,
      w & 255,
      1,
      1,
      0x11,
      0,
      255,
      217,
    ]).toString('base64')
  const src = jpeg(256, 210)
  const ext = {
    version: 1,
    angle: 15,
    faces: { front: { src, slope: src, measure: { rise: 0.42, span: 0.82 } } },
    roof: { type: 'gable', axis: 'x', rise: 2, overhang: 0.13, hip: 0.2, src },
  }
  assert.equal(validateJpeg(src), src)
  assert.deepEqual(readProject({ ...alderHouse(), exterior: ext }).exterior, ext)
  assert.ok(!JSON.stringify(withoutTextures(ext)).includes('base64'))
  assert.equal(withoutTextures(ext).roof.rise, 2)
  assert.throws(() => readExterior({ ...ext, version: 2 }))
  assert.throws(() => readExterior({ ...ext, angle: Infinity }))
  assert.throws(() => readExterior({ ...ext, roof: { ...ext.roof, axis: 'z' } }))
  assert.throws(() => readExterior({ ...ext, roof: { ...ext.roof, overhang: -1 } }))
  for (const s of [
    'https://example.org/a.jpg',
    'file:///photo.jpg',
    'data:image/svg+xml;base64,YQ==',
    'data:image/jpeg;base64,/9j/AAAA',
    jpeg(2049, 10),
    jpeg(3, 0),
  ]) {
    assert.throws(() => readExterior({ ...ext, faces: { left: { src: s } } }))
    assert.throws(() => readExterior({ ...ext, roof: { ...ext.roof, src: s } }))
  }
})
