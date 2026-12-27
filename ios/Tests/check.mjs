import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseLidar } from '../../src/lidar.js'
import { area } from '../../src/geometry.js'
import { newProject, readProject } from '../../src/model.js'

const scan = JSON.parse(readFileSync(0, 'utf8'))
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
