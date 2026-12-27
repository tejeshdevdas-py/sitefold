import assert from 'node:assert/strict'
import test from 'node:test'
import { edges, rect } from '../src/geometry.js'
import { furniture, item, newProject, readProject, room } from '../src/model.js'
import { fitsObject, parseLidar } from '../src/lidar.js'
import { copyFloor, snapshot } from '../src/renovation.js'
import { furnish, kit } from '../src/furniture.js'

function capture() {
  const outline = rect(0, 0, 6, 4)
  return {
    format: 'sitefold-lidar',
    version: 1,
    name: 'Stair hall',
    units: 'm',
    floors: [outline],
    walls: edges(outline).map(([a, b]) => ({ a, b, height: 2.8, confidence: 'high' })),
    openings: [],
    objects: [
      { type: 'stairs', x: 2, y: 1, angle: -90, w: 1, d: 3.2, confidence: 'low' },
      { type: 'chair', x: 5, y: 3, angle: 0, w: 0.6, d: 0.7, confidence: 'low' },
    ],
  }
}

test('stairs keep their measured footprint when importing without furniture', () => {
  const data = capture()
  const saved = structuredClone(data)
  const result = parseLidar(data, { includeObjects: false })
  assert.deepEqual(data, saved)
  assert.equal(result.lowConfidence, 1)
  assert.deepEqual(result.markers, [{ x: 2, y: 1, label: 'Stairs' }])
  assert.match(result.warnings.join(' '), /arrow points upstairs/)
  assert.equal(result.room.items.length, 1)
  const [flight] = result.room.items
  assert.deepEqual(flight, { ...item('stairs', 2, 1), id: flight.id, stairUncertain: true })
  assert.equal(parseLidar(data).room.items.length, 2)
})

test('the run stays along the long axis when the scan rotates into plan coordinates', () => {
  const data = capture()
  const rotate = (p) => ({ x: 20 - p.y, y: 14 + p.x })
  data.floors = [data.floors[0].map(rotate)]
  data.walls = data.walls.map((s) => ({ ...s, a: rotate(s.a), b: rotate(s.b) }))
  const [stair] = data.objects
  data.objects = [{ ...stair, ...rotate(stair), w: 3.2, d: 1, angle: 90 }]
  const local = parseLidar(data).room.items[0]
  assert.ok(Math.abs(local.x - 2) < 1e-6 && Math.abs(local.y - 1) < 1e-6)
  assert.equal(local.angle, 0)
  assert.equal(local.stairUncertain, true)
  const world = parseLidar(data, { world: true }).room.items[0]
  assert.deepEqual([world.x, world.y, world.angle], [19, 16, 90])
  assert.equal(fitsObject(world, data.floors[0]), true)
  data.objects[0].x += 1
  const rejected = parseLidar(data, { includeObjects: false })
  assert.equal(rejected.room.items.length, 0)
  assert.match(rejected.warnings.join(' '), /Skipped 1 object/)
})

test('stair properties and rotated underlay survive project and snapshot reload', () => {
  const project = newProject('Home')
  const [floor] = project.floors
  const hall = room('hall', rect(0, 0, 5, 6))
  const flight = item('stairs', 2.5, 3, 90)
  hall.items.push(flight, item('desk', 4, 4))
  floor.rooms.push(hall)
  floor.underlay = { src: 'data:image/png;base64,AAAA', x: 1, y: 2, w: 3, h: 4, angle: -32.4 }
  for (const role of ['both', 'up', 'down']) {
    flight.stairRole = role
    flight.stairUncertain = role === 'up'
    floor.baseline = snapshot(floor, 'Before')
    const upper = copyFloor(floor, 'Upper', false)
    assert.equal(upper.rooms[0].items.length, 1)
    const [copy] = upper.rooms[0].items
    assert.notEqual(copy.id, flight.id)
    assert.deepEqual(copy, { ...flight, id: copy.id })
    assert.deepEqual(readProject(JSON.parse(JSON.stringify(project))).floors[0], floor)
  }
  flight.stairRole = 'other'
  assert.throws(() => readProject(project), /stair connection/)
  flight.stairRole = 'up'
  flight.stairUncertain = 'yes'
  assert.throws(() => readProject(project), /stair direction/)
  flight.stairUncertain = false
  floor.underlay.angle = Infinity
  assert.throws(() => readProject(project), /supported range/)
})

test('an isolated stair marker uses a flat footprint instead of spanning a missing floor', () => {
  const batch = kit()
  const flight = item('stairs', 0, 0, 90)
  furnish(batch, flight, 2.7)
  const mesh = batch.finish()
  mesh.geometry.computeBoundingBox()
  const { min, max } = mesh.geometry.boundingBox
  assert.ok(Math.abs(max.z - min.z - furniture.stairs[1]) < 1e-6)
  assert.ok(Math.abs(max.x - min.x - furniture.stairs[2]) < 1e-6)
  assert.ok(min.y >= -1e-6 && max.y < 0.05)
  mesh.geometry.dispose()
  mesh.material.dispose()
})
