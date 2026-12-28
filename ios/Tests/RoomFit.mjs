import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseLidar } from '../../src/lidar.js'
import { area, perimeter } from '../../src/geometry.js'
import { unpackScans } from '../../src/scanBundle.js'
import { newProject, readProject } from '../../src/model.js'

if (process.argv[2]) {
  const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const { room } = parseLidar(unpackScans([raw]).scans[0])
  assert.equal(room.camera.method, 'photos')
  if (process.argv[3] === 'video') {
    assert.equal(room.camera.capture, 'video')
    assert.equal(room.camera.experimental, true)
  }
  assert.equal(room.camera.referenceLength, 5.2)
  assert.equal(room.points.length, 4)
  assert.ok(Math.abs(area(room.points) - 20.8) < 1.05)
  assert.ok(Math.abs(perimeter(room.points) - 18.4) < 0.45)
  console.log('Passed unposed image set to editable room.', area(room.points), perimeter(room.points))
  process.exit(0)
}

const scans = readFileSync(0, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
assert.equal(scans.length, 4)
for (const [i, scan] of scans.entries()) {
  const { room } = parseLidar(unpackScans([scan]).scans[0])
  assert.equal(room.points.length, 4)
  assert.ok(Math.abs(area(room.points) - [20, 31.25, 20, 20.808][i]) < 0.001)
  assert.ok(Math.abs(room.height - [2.8, 3.5, 2.7, 2.55][i]) < 0.001)
  if (i < 2) assert.ok(Math.abs(room.openings[0].width - [0.9, 1.125][i]) < 0.001)
  const project = newProject('Camera measurement')
  project.floors[0].rooms = [room]
  const saved = readProject(JSON.parse(JSON.stringify(project)))
  assert.deepEqual(saved.floors[0].rooms[0].points, room.points)
}
console.log('Passed camera room geometry, doors, reference scale, height and project persistence.')
