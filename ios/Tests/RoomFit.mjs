import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseLidar } from '../../src/lidar.js'
import { area } from '../../src/geometry.js'
import { unpackScans } from '../../src/scanBundle.js'
import { newProject, readProject } from '../../src/model.js'

const scans = readFileSync(0, 'utf8').trim().split('\n').map(line => JSON.parse(line))
assert.equal(scans.length, 4)
for (const [i,scan] of scans.entries()) {
  const {room} = parseLidar(unpackScans([scan]).scans[0])
  assert.equal(room.points.length, 4)
  assert.ok(Math.abs(area(room.points) - [20,31.25,20,20.808][i]) < 0.001)
  assert.ok(Math.abs(room.height - [2.8,3.5,2.7,2.55][i]) < 0.001)
  if (i<2) assert.ok(Math.abs(room.openings[0].width - [0.9,1.125][i]) < 0.001)
  const project = newProject('Camera measurement')
  project.floors[0].rooms = [room]
  const saved = readProject(JSON.parse(JSON.stringify(project)))
  assert.deepEqual(saved.floors[0].rooms[0].points, room.points)
}
console.log('Passed camera room geometry, doors, reference scale, height and project persistence.')
