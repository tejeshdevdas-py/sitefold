import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLidar } from '../src/lidar.js'
import { area, dist, edges, perimeter } from '../src/geometry.js'
import { mergeScans } from '../src/mergeScans.js'
import { newProject, readProject } from '../src/model.js'
import { sampleScan } from '../src/sampleScan.js'
import { sampleFloor } from '../src/sampleFloor.js'
import { readScans } from '../src/scanBundle.js'
import { cameraScale, cameraSource, wallFit } from '../src/cameraRoom.js'

const motion = { method: 'motion', heightMeasured: true, guided: false, scaled: false, residual: 0.012 }
const photos = { ...motion, method: 'photos', scaled: true, referenceWall: 0, referenceLength: 5.4 }
const project = (rooms) => {
  const project = newProject('Camera survey')
  project.floors[0].rooms = rooms
  return readProject(JSON.parse(JSON.stringify(project)))
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)

test('camera motion keeps metric walls, concavities, openings and only numeric capture context', () => {
  const scan = {
    ...sampleScan,
    objects: [],
    camera: { ...motion, image: 'discard', device: 'discard' },
  }
  const { room, warnings } = parseLidar(scan)
  near(area(room.points), 20.38)
  near(perimeter(room.points), 19)
  assert.equal(room.height, 2.65)
  assert.equal(room.openings.length, 3)
  assert.deepEqual(room.camera, motion)
  assert.deepEqual(project([room]).floors[0].rooms[0], room)
  assert.deepEqual(warnings, [])
  assert.equal(cameraScale(motion, 'm'), 'Scale from camera motion')
  assert.equal(wallFit(motion, 'm'), '1.2 cm')
  assert.equal(wallFit(motion, 'ft'), '0.5 in')
})

test('photo scale follows its original wall through winding normalization and project edits', async () => {
  const scan = { ...sampleScan, floors: [[...sampleScan.floors[0]].reverse()], camera: photos }
  const input = JSON.stringify(scan)
  const batch = await readScans([
    { name: 'camera.sitefold-room.json', size: input.length, text: async () => input },
  ])
  const { room, referenceEdge } = parseLidar(batch.scans[0], { includeObjects: false })
  assert.equal(cameraSource(room.camera), 'Room photos')
  assert.equal(cameraScale(room.camera, 'ft'), 'Reference wall · 17.72 ft')
  near(dist(...edges(room.points)[referenceEdge]), 5.4)
  near(area(room.points), 20.38)
  room.points = room.points.map((p) => ({ ...p, x: p.x * 1.1 }))
  assert.deepEqual(project([room]).floors[0].rooms[0].camera, photos)
})

test('a default height is distinguished from detected and manually entered values', () => {
  const scan = { ...sampleScan, camera: { ...motion, guided: true, heightMeasured: false } }
  const { room, warnings } = parseLidar(scan)
  assert.equal(room.height, 2.7)
  assert.match(warnings.join(' '), /default height/)
  assert.equal(cameraSource(room.camera), 'Guided camera scan')
  assert.equal(wallFit(room.camera, 'm'), '')
  const entered = parseLidar({ ...scan, camera: { ...motion, heightEntered: true } })
  assert.equal(entered.room.height, 2.65)
  assert.equal(project([entered.room]).floors[0].rooms[0].camera.heightEntered, true)
})

test('invalid or inconsistent camera scale and height evidence never becomes a measured room', () => {
  for (const camera of [
    {},
    { ...motion, method: 'photos' },
    { ...photos, scaled: false },
    { ...photos, referenceLength: undefined },
    { ...photos, referenceLength: 4 },
    { ...photos, referenceWall: 99 },
    { ...photos, referenceWall: 1.5 },
    { ...motion, residual: NaN },
    { ...motion, residual: -1 },
    { ...motion, guided: 'false' },
    { ...motion, heightMeasured: false, heightEntered: true },
  ])
    assert.throws(() => parseLidar({ ...sampleScan, camera }))
  assert.throws(() => parseLidar({ ...sampleScan, walls: [], camera: motion }), /height/)
  const room = parseLidar({ ...sampleScan, camera: motion }).room
  assert.throws(() => project([{ ...room, camera: { ...motion, method: 'photos' } }]), /scale/)
})

test('merging a camera room with independent RoomPlan captures preserves its measurement provenance', () => {
  const batch = sampleFloor.map((scan, i) => (i === 1 ? { ...scan, camera: motion } : scan))
  const { rooms, unplaced } = mergeScans(batch)
  assert.deepEqual(unplaced, [])
  assert.deepEqual(
    project(rooms).floors[0].rooms.map((r) => r.camera),
    batch.map((r) => r.camera),
  )
})

test('video scale uses the verified printed marker without inventing a reference wall', () => {
  const marker = {
    ...motion,
    method: 'photos',
    scaled: true,
    scaleMarker: 0.15,
    capture: 'video',
    experimental: true,
  }
  const { room, referenceEdge } = parseLidar({ ...sampleScan, camera: marker })
  assert.equal(referenceEdge, undefined)
  assert.deepEqual(project([room]).floors[0].rooms[0].camera, marker)
  assert.match(cameraScale(marker, 'm'), /15 cm/)
  assert.equal(cameraSource(marker), 'Room video')
  for (const bad of [
    { scaled: false },
    { scaleMarker: 0.18 },
    { referenceWall: 0 },
    { capture: 'url' },
    { method: 'motion' },
  ])
    assert.throws(() => parseLidar({ ...sampleScan, camera: { ...marker, ...bad } }))
})
