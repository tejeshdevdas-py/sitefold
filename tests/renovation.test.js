import test from 'node:test'
import assert from 'node:assert/strict'
import {
  copyFloor,
  exampleProject,
  reorderFloor,
  restoreLayout,
  shiftFloor,
  snapshot,
} from '../src/renovation.js'
import { readProject, sample } from '../src/model.js'
import { area, pt } from '../src/geometry.js'
import { roomError } from '../src/operations.js'
import { roomFinish } from '../src/finishes.js'
import { breakdown, estimateCSV } from '../src/costing.js'
import { estimateDelta } from '../src/estimateDelta.js'

function reload(project) {
  return readProject(JSON.parse(JSON.stringify(project)))
}
const photo = 'data:image/png;base64,AAAA'
const fieldNote = {
  id: 'observation',
  x: 2,
  y: 2,
  photo,
  title: 'Field visit',
  text: 'Outlet',
  status: 'Open',
}

test('The previous project format opens without a snapshot and chooses defaults by room', () => {
  const p = sample(),
    restored = reload(p)
  assert.deepEqual(restored.floors, p.floors)
  assert.equal(roomFinish(restored.floors[0].rooms[0]), 'oak')
  assert.equal(roomFinish(restored.floors[0].rooms[1]), 'stone')
})

test('All floors and the renovation reference retain valid editing geometry, finishes and identities', () => {
  const project = exampleProject()
  assert.deepEqual(reload(project).floors, project.floors)
  for (const f of [...project.floors, project.floors[0].baseline]) {
    for (const r of f.rooms) assert.equal(roomError(r, f.rooms), '', r.name)
  }
  assert.equal(project.floors[0].baseline.rooms[0].finish, 'linen')
})
test('Saving twice excludes nested copies, field notes, photos and drawing images', () => {
  const f = exampleProject().floors[0]
  f.rooms[0].notes.push(fieldNote)
  f.underlay = { src: photo, x: 0, y: 0, w: 5, h: 8 }
  f.dimensions.push({ id: 'dim', a: pt(0, 0), b: pt(1, 1) })
  const b = snapshot(f, ' Original ', 123)
  assert.equal(b.name, 'Original')
  assert.equal(b.created, 123)
  assert.ok(!JSON.stringify(b).includes(photo))
  assert.equal(b.baseline, undefined)
  f.dimensions[0].a.x = 7
  f.rooms[0].items[0].x = 0
  assert.equal(b.dimensions[0].a.x, 0)
  assert.notEqual(b.rooms[0].items[0].x, 0)
})

test('Restoring retains live notes and the reference, and refuses to orphan a note', () => {
  const f = exampleProject().floors[0]
  f.rooms[0].notes.push({ ...fieldNote })
  const restored = restoreLayout(f).floor
  assert.deepEqual(restored.rooms[0].notes, [fieldNote])
  assert.equal(restored.baseline, f.baseline)
  assert.equal(restored.rooms[0].finish, 'linen')
  assert.equal(f.rooms[0].finish, 'oak')
  f.rooms[0].notes[0].y = 4.5
  const unchanged = structuredClone(f)
  assert.match(restoreLayout(f).error, /Living Room/)
  assert.deepEqual(f, unchanged)
  f.baseline.rooms.shift()
  assert.ok(restoreLayout(f).error)
})

test('Import rejects collisions between reference layouts, unrelated floors and retained notes', () => {
  const p = exampleProject()
  const b = p.floors[0].baseline
  b.rooms[0].items[0].id = p.floors[1].rooms[1].id
  assert.throws(() => reload(p), /identifier/)
  p.floors[0].rooms[0].notes.push(fieldNote)
  b.rooms[0].items[0].id = fieldNote.id
  assert.throws(() => reload(p), /identifier/)
  b.rooms[0].items[0].id = 'fresh'
  b.rooms[0].points[1].x = Infinity
  assert.throws(() => readProject(p))
})
test('Floor copies have new object IDs and do not duplicate photos or linked costs', () => {
  const project = exampleProject()
  const floor = project.floors[0]
  floor.rooms[0].notes.push(fieldNote)
  floor.dimensions = [{ id: 'd', a: pt(1, 2), b: pt(4, 5) }]
  const furnished = copyFloor(floor, 'Furnished'),
    blank = copyFloor(floor, 'Empty', false)
  project.floors.push(furnished, blank)
  assert.equal(furnished.rooms[0].items.length, floor.rooms[0].items.length)
  assert.equal(blank.rooms[0].items.length, 0)
  assert.equal(furnished.baseline, undefined)
  assert.equal(furnished.rooms[0].notes.length, 0)
  assert.deepEqual(reload(project).floors, project.floors)
  assert.equal(project.estimate.items[0].scope, 'finish:oak')
  assert.equal(project.estimate.items.length, 10)
})

test('Alignment translates the complete floor including layout, underlay, labels and pins once', () => {
  const p = exampleProject(),
    f = p.floors[0]
  f.rooms[0].notes.push(fieldNote)
  f.underlay = { src: photo, x: 0, y: 0, w: 16, h: 11 }
  f.dimensions = [{ id: 'd', a: pt(1, 2), b: pt(4, 5) }]
  f.baseline = snapshot(f, 'Original')
  const shifted = shiftFloor(f, 2, -1)
  assert.equal(shifted.underlay.y, -1)
  assert.equal(shifted.rooms[0].notes[0].x, 4)
  assert.equal(shifted.rooms[0].label.x, f.rooms[0].label.x + 2)
  assert.deepEqual(shifted.baseline.dimensions[0].a, pt(3, 1))
  assert.deepEqual(shifted.baseline.rooms[0].points, shifted.rooms[0].points)
  assert.deepEqual(shifted.rooms[0].openings, f.rooms[0].openings)
  assert.ok(Math.abs(area(shifted.rooms[0].points) - area(f.rooms[0].points)) < 0.00001)
  p.floors[0] = shifted
  assert.deepEqual(reload(p).floors, p.floors)
})

test('Reordering changes elevation order only, and the original array still supports undo', () => {
  const { floors } = exampleProject()
  const id = floors[0].id
  const reversed = reorderFloor(floors, id, 1)
  assert.equal(reversed[1], floors[0])
  assert.equal(reorderFloor(floors, id, -1), floors)
  assert.equal(reorderFloor(floors, 'unknown', 1), floors)
  assert.deepEqual(reorderFloor(reversed, id, -1), floors)
})

test('Finish pricing follows room finishes on both floors with distinct rates, waste and tax', () => {
  const project = reload(exampleProject())
  const { floors } = project
  const first = breakdown(project)
  const line = (costs, finish) => costs.items.find((i) => i.scope === 'finish:' + finish)
  assert.equal(line(first, 'oak').quantity, 68.59)
  assert.equal(line(first, 'walnut').quantity, 0)
  assert.deepEqual(first.missing, 0)
  assert.equal(estimateDelta(project, floors[0]).total, -8.86)
  const study = floors[0].rooms[4]
  study.finish = 'walnut'
  const second = breakdown(project)
  assert.equal(line(second, 'walnut').quantity, 14.08)
  assert.equal(line(second, 'oak').quantity, 68.59)
  // The upstairs lounge and downstairs main bedroom still use ash.
  assert.equal(line(second, 'ash').quantity, 48.97)
  assert.match(estimateCSV(project), /Walnut · All floors/)
  assert.deepEqual(reload(project).estimate.items, project.estimate.items)
})
