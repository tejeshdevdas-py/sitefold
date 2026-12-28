import test from 'node:test'
import assert from 'node:assert/strict'
import { walkBuilding } from '../src/walkBuilding.js'
import { packScans, unpackScans } from '../src/scanBundle.js'
import { buildingModel } from '../src/building.js'
import { readProject } from '../src/model.js'
import { sampleFloor } from '../src/sampleFloor.js'
import { surveyInput } from '../src/surveyMesh.js'

const scan = (storey, elevation, dx = 0) => {
  const s = JSON.parse(JSON.stringify(sampleFloor[0]))
  for (const p of [
    ...s.floors[0],
    ...[...s.walls, ...s.openings].flatMap((o) => [o.a, o.b]),
    ...s.objects,
  ])
    p.x += dx
  return { ...s, storey, elevation }
}
test('walks preserve same-shaped storeys, world offsets and measured rises through backup and survey', () => {
  const batch = unpackScans([packScans([scan(0, 0), scan(1, 3.2), scan(2, 6.1, 1.25)], true)])
  const { floors } = readProject(walkBuilding(batch))
  assert.equal(floors.length, 3)
  assert.ok(Math.abs(floors[2].rooms[0].points[0].x - floors[0].rooms[0].points[0].x - 1.25) < 1e-6)
  assert.equal(surveyInput(floors)[0].rise, 3.2)
  assert.deepEqual(
    buildingModel(floors).levels.map((l) => l.elevation),
    [0, 3.2, 6.1],
  )
})
test('building review refuses mixed sessions, gaps, inconsistent elevations and impossible rises', () => {
  for (const bad of [
    [scan(0, 0), scan(2, 3)],
    [scan(0, 0), scan(1, 1)],
    [scan(0, 0), scan(1, 3), scan(1, 3.1, 8)],
    [scan(0, 0), { ...sampleFloor[1] }],
  ]) {
    assert.throws(() => walkBuilding(packScans(bad, true)))
  }
  assert.throws(() => walkBuilding(packScans([scan(0, 0), scan(1, 3)], false)))
})
