import { sample, room, newFloor } from '../src/model.js'
import { rect, wallArea } from '../src/geometry.js'
import { nearestWall } from '../src/operations.js'
import { breakdown } from '../src/costing.js'
import { wallSegments } from '../src/sceneGeometry.js'
import { makeSnapper, snapPoint } from '../src/photoGeometry.js'
import { recognizePlan } from '../src/recognition.js'
import assert from 'node:assert/strict'

const project = sample()
project.estimate.items = Array.from({ length: 500 }, (_, id) => ({ ...project.estimate.items[1], id }))
const floor = newFloor(
  'Office',
  Array.from({ length: 200 }, (_, i) => ({
    ...room('office', rect((i % 20) * 4, Math.floor(i / 20) * 3, 4, 3)),
    openings: [
      { type: 'door', width: 0.9, t: 0.4, edge: 0, id: 'door' + i },
      { type: 'window', width: 1.6, t: 0.5, edge: 1, id: 'window' + i },
    ],
  })),
)
const probes = Array.from({ length: 120 }, (_, i) => ({ x: (i * 3.272) % 80, y: (i * 2.503) % 30 }))
function bench(name, work) {
  const times = []
  let result
  for (let i = 0; i < 16; i++) {
    const start = performance.now()
    const value = work()
    if (i > 0 && result !== value) throw Error('Non-deterministic result')
    result = value
    if (i > 2) times.push(performance.now() - start)
  }
  console.log(
    name,
    'median ms',
    times.sort((a, b) => a - b)[6].toFixed(3),
    'checksum',
    result.toFixed(5),
  )
}
bench('500 quote rows', () => breakdown(project).total)
bench('200 rooms, 400 openings', () => floor.rooms.reduce((s, r) => s + wallArea(r, floor), 0))
bench('120 nearest walls', () => probes.reduce((s, p) => s + nearestWall(p, floor.rooms).distance, 0))
bench('partition 200 rooms', () => wallSegments(floor.rooms).length)
const traced = Array.from({ length: 500 }, (_, i) => ({
  points: rect((i % 25) * 74, Math.floor(i / 25) * 70, 72, 68),
}))
const points = Array.from({ length: 2000 }, (_, i) => ({ x: (i * 17) % 1920, y: (i * 127) % 1440 }))
const draft = [
  { x: 280, y: 600 },
  { x: 280, y: 950 },
]
const indexed = makeSnapper(traced)
const full = (p) => snapPoint(p, draft, traced, 8)
const fast = (p) => indexed(p, draft, 8)
assert.deepEqual(points.map(full), points.map(fast))
for (const fn of [full, fast]) {
  bench('2000 trace snaps, ' + fn.name, () => points.reduce((s, p) => s + fn(p).x, 0))
}

// Keep fixture construction and file decoding outside the timed section.
const width = 1600,
  height = 1000
const data = new Uint8ClampedArray(width * height * 4).fill(255)
for (let y = 46; y < 954; y++)
  for (let x = 46; x < 1554; x++) {
    if ((x - 46) % 250 >= 8 && (y - 46) % 225 >= 8) continue
    const i = 4 * (y * width + x)
    data[i] = data[i + 1] = data[i + 2] = 36
  }
bench('1600 × 1000 raster, 24 rooms', () => {
  const rooms = recognizePlan({ data, width, height }, 0.02)
  assert.equal(rooms.length, 24)
  return rooms.reduce((sum, r) => sum + r.points.length, 0)
})
