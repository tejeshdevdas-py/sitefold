import test from 'node:test'
import assert from 'node:assert/strict'
import { area, bounds, edges, inside, openingLine, overlaps, pt, rect } from '../src/geometry.js'
import { recognizePlan } from '../src/recognition.js'
import { furnishRooms } from '../src/layout.js'
import { newProject, readProject, room } from '../src/model.js'
import { roomError } from '../src/operations.js'

// Draw in metres so the same fixture can be sampled at several resolutions.
function drawing(ppm = 50, paper = 252, ink = 32) {
  const width = 12 * ppm,
    height = 9 * ppm
  const data = new Uint8ClampedArray(width * height * 4)
  function fill(x, y, w, d, v = ink) {
    for (let row = Math.round(y * ppm); row < Math.round((y + d) * ppm); row++)
      for (let col = Math.round(x * ppm); col < Math.round((x + w) * ppm); col++) {
        const i = (row * width + col) * 4
        data[i] = data[i + 1] = data[i + 2] = v
        data[i + 3] = 255
      }
  }
  fill(0, 0, 12, 9, paper)
  function outline(points, thickness = 0.12) {
    const half = thickness / 2
    for (const line of edges(points)) {
      const { x, y, w, d } = bounds(line)
      fill(x - half, y - half, w + thickness, d + thickness)
    }
  }
  const image = { width, height, data }
  return { image, fill, outline, read: () => recognizePlan(image, 1 / ppm) }
}

function example(ppm, paper, ink) {
  const d = drawing(ppm, paper, ink)
  d.outline(rect(1, 1, 10, 6))
  d.fill(6.94, 1, 0.12, 6)
  d.fill(6.86, 3, 0.28, 1, paper)
  d.fill(7, 4, 0.9, 0.025)
  d.fill(2, 0.9, 2, 0.2, paper)
  d.fill(2, 0.94, 2, 0.02)
  d.fill(2, 1.04, 2, 0.02)
  return d
}

for (const [ppm, paper, ink] of [
  [50, 255, 0],
  [100, 208, 60],
  [50, 22, 244],
  [25, 247, 40],
]) {
  test('Walls, a window and a single shared door at ' + ppm + ' px/m on paper ' + paper, () => {
    const rooms = example(ppm, paper, ink).read()
    assert.equal(rooms.length, 2)
    assert.deepEqual(
      rooms.map((r) => Math.round(area(r.points))),
      [36, 24],
    )
    assert.equal(overlaps(rooms[0].points, rooms[1].points), false)
    const cuts = rooms.flatMap((r) => r.openings)
    assert.equal(cuts.length, 2)
    assert.ok(Math.abs(cuts.find((o) => o.type === 'door').width - 1) < 0.05)
    assert.ok(Math.abs(cuts.find((o) => o.type === 'window').width - 2) < 0.05)
  })
}

test('A partial dividing wall meets a perpendicular partition at a T', () => {
  const d = example(50, 255, 0)
  d.fill(7, 4.94, 4, 0.12)
  const rooms = d.read()
  assert.deepEqual(
    rooms.map((r) => Math.round(area(r.points))),
    [36, 16, 8],
  )
  assert.equal(rooms.flatMap((r) => r.openings).length, 2)
})

test('An L-shaped floor keeps the reentrant corner and has no invented room', () => {
  const d = drawing()
  d.outline([pt(1, 1), pt(9, 1), pt(9, 4), pt(5, 4), pt(5, 7), pt(1, 7)])
  const rooms = d.read()
  assert.equal(rooms.length, 1)
  assert.equal(rooms[0].points.length, 6)
  assert.equal(area(rooms[0].points), 36)
})

test('A pair of outlines without solid fill yields wall centre lines', () => {
  const d = drawing()
  d.outline(rect(0.94, 0.94, 6.12, 4.12), 0.04)
  d.outline(rect(1.06, 1.06, 5.88, 3.88), 0.04)
  const rooms = d.read()
  assert.equal(rooms.length, 1)
  assert.equal(area(rooms[0].points), 24)
})

test('A blank page, open outline, invalid calibration and bad pixel buffer stay empty', () => {
  const d = drawing()
  assert.deepEqual(d.read(), [])
  d.outline(rect(1, 1, 7, 5))
  assert.deepEqual(recognizePlan(d.image, 0), [])
  assert.deepEqual(recognizePlan(d.image, NaN), [])
  assert.deepEqual(recognizePlan({ ...d.image, data: [] }, 0.02), [])
  d.fill(2, 0.5, 4, 1, 252)
  assert.deepEqual(d.read(), [])
})

test('Rotation correction preserves registration with a skewed drawing', () => {
  const d = example(50, 255, 0)
  const { width: w, height: h, data } = d.image
  const source = data.slice()
  const a = (-3 * Math.PI) / 180,
    s = Math.sin(a),
    c = Math.cos(a)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.floor(c * (x - w / 2) + s * (y - h / 2) + w / 2)
      const sy = Math.floor(c * (y - h / 2) - s * (x - w / 2) + h / 2)
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue
      const i = 4 * (y * w + x)
      data[i] = data[i + 1] = data[i + 2] = source[4 * (sy * w + sx)]
    }
  const rooms = d.read()
  assert.equal(rooms.length, 2)
  assert.ok(Math.abs(rooms.reduce((sum, r) => sum + area(r.points), 0) - 60) < 0.55)
  assert.ok(Math.abs(rooms[0].points[0].y - (4.5 - 5 * s - 3.5 * c)) < 0.04)
  assert.equal(rooms.flatMap((r) => r.openings).length, 2)
})

test('Optional furniture leaves both sides of a door clear and survives a project backup', () => {
  const rooms = example(50, 255, 0)
    .read()
    .map(({ kind, points, name, openings }, i) => ({
      ...room(kind, points, name),
      openings: openings.map((o, j) => ({ ...o, id: 'op' + i + '_' + j })),
    }))
  const furnished = furnishRooms(rooms)
  assert.equal(rooms[0].items.length, 0)
  assert.ok(furnished[0].items.some((i) => i.type === 'sofa'))
  assert.ok(furnished[1].items.some((i) => i.type === 'bed'))
  const cut = furnished.flatMap((r) =>
    r.openings.filter((o) => o.type === 'door').map((o) => openingLine(r, o)),
  )[0]
  const clearance = rect(cut[0].x - 1, 3, 2, 1)
  for (const r of furnished) {
    assert.equal(roomError(r, furnished), '')
    const footprints = []
    for (const i of r.items) {
      const [w, d] = i.angle % 180 ? [i.d, i.w] : [i.w, i.d]
      const footprint = rect(i.x - w / 2, i.y - d / 2, w, d)
      assert.ok(footprint.every((p) => inside(p, r.points)))
      assert.equal(overlaps(footprint, clearance), false)
      assert.ok(!footprints.some((f) => overlaps(footprint, f)))
      footprints.push(footprint)
    }
  }
  const project = newProject('Detection')
  project.floors[0].rooms = furnished
  project.floors[0].underlay = {
    x: 0,
    y: 0,
    w: 12,
    h: 9,
    src: 'data:image/png;base64,AAAA',
    hidden: true,
  }
  const restored = readProject(JSON.parse(JSON.stringify(project)))
  assert.deepEqual(restored.floors, project.floors)
})
