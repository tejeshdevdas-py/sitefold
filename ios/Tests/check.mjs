import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseLidar } from '../../src/lidar.js'
import { area } from '../../src/geometry.js'
import { newProject, readProject } from '../../src/model.js'

import { mergeScans } from '../../src/mergeScans.js'
import { unpackScans } from '../../src/scanBundle.js'
const [scan, floor] = readFileSync(0, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
const batch = unpackScans([floor])
assert.equal(batch.sharedFrame, true)
const merged = mergeScans(batch.scans, batch)
assert.deepEqual(
  merged.rooms.map((r) => r.name),
  ['Room 1', 'Room 2'],
)
assert.deepEqual(merged.unplaced, [])
assert.equal(merged.joins[0].method, 'door')
assert.equal(merged.joins[0].duplicates, 1)
assert.equal(merged.rooms.flatMap((r) => r.openings).length, 1)
assert.ok(Math.abs(merged.rooms.reduce((n, r) => n + area(r.points), 0) - 30) < 0.00001)
const joined = newProject('Native floor')
joined.floors[0].rooms = merged.rooms
assert.deepEqual(readProject(joined).floors[0].rooms, merged.rooms)
console.log('Two native rooms connected through one shared doorway and survived backup validation.')
for (const floors of [scan.floors, []]) {
  const { room, lowConfidence } = parseLidar({ ...scan, floors })
  const close = (metric, expected) =>
    assert.ok(Math.abs(metric - expected) < 1e-5, metric + ' vs ' + expected)
  close(area(room.points), 15)
  close(room.height, 2.6)
  assert.equal(lowConfidence, 1)
  const [door] = room.openings
  close(door.width, 0.9)
  const p = room.points[door.edge],
    q = room.points[(door.edge + 1) % room.points.length]
  close(p.x + (q.x - p.x) * door.t, 1)
  close(p.y + (q.y - p.y) * door.t, 0)
  const [sofa] = room.items
  assert.equal(sofa.type, 'sofa')
  close(sofa.x, 3)
  close(sofa.y, 2)
  close(sofa.d, 0.9)
  close(Math.cos((sofa.angle * Math.PI) / 180), 1)
  const project = newProject('Native capture')
  project.floors[0].rooms = [room]
  assert.deepEqual(readProject(project).floors[0].rooms, [room])
}
console.log('Swift scan decoded as an editable room from both floor and wall measurements.')
