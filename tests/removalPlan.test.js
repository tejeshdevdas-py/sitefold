import assert from 'node:assert/strict'
import test from 'node:test'
import { pt, rect, uid } from '../src/geometry.js'
import { item, newFloor, newProject, readProject, room } from '../src/model.js'
import { interpret } from '../src/proposals.js'
import { clearPlanFurniture } from '../src/removalPlan.js'
import { snapshot } from '../src/renovation.js'
import { checkpoint } from '../src/siteVisits.js'

function fixture() {
  const project = newProject('Plan clearing')
  const [ground] = project.floors
  const upper = newFloor('Upper floor')
  const kitchen = room('kitchen', rect(0, 0, 8, 8))
  const hall = room('hall', rect(8, 0, 8, 8))
  const studio = room('office', rect(0, 0, 8, 8))
  kitchen.items = ['table', 'stove', 'sink', 'chair', 'counter', 'fridge'].map((type, i) =>
    item(type, 1 + i, 2),
  )
  hall.items = [item('stairs', 11, 3), item('plant', 10, 4)]
  studio.items = [item('chair', 2, 2), item('desk', 4, 4)]
  kitchen.notes = [
    { ...pt(1, 1), id: uid(), title: 'Verify range', text: 'Gas point', photo: '', status: 'Open' },
  ]
  kitchen.openings = [{ id: uid(), type: 'window', edge: 0, t: 0.5, width: 1.2, flip: false }]
  ground.dimensions = [{ id: uid(), a: pt(0, 0), b: pt(8, 0) }]
  ground.rooms = [kitchen, hall]
  ground.baseline = snapshot(ground, 'Original layout')
  ground.surveys = [checkpoint(ground, 'Comparison visit')]
  upper.rooms = [studio]
  project.floors.push(upper)
  return { project, ground, upper, kitchen, hall, studio }
}

test('previews room, floor and whole-project clear using one movable furniture policy', () => {
  const { project, ground, upper, kitchen, hall } = fixture()
  const original = structuredClone(project)
  const one = clearPlanFurniture(project.floors, {
    scope: 'room',
    floorId: ground.id,
    roomId: kitchen.id,
  })
  assert.equal(one.removed, 2)
  assert.equal(one.rooms, 1)
  assert.deepEqual(
    one.types,
    new Map([
      ['table', 1],
      ['chair', 1],
    ]),
  )
  assert.strictEqual(one.floors[1], upper)
  assert.strictEqual(one.floors[0].rooms[1], hall)
  assert.deepEqual(
    one.floors[0].rooms[0].items,
    interpret('Clear furniture', ground, kitchen).floor.rooms[0].items,
  )

  const level = clearPlanFurniture(project.floors, { scope: 'floor', floorId: ground.id })
  assert.equal(level.removed, 3)
  assert.equal(level.rooms, 2)
  assert.strictEqual(level.floors[1], upper)
  assert.deepEqual(
    level.floors[0].rooms[1].items.map(({ type }) => type),
    ['stairs'],
  )

  const all = clearPlanFurniture(project.floors, { scope: 'project' })
  assert.equal(all.removed, 5)
  assert.equal(all.rooms, 3)
  assert.equal(all.types.get('chair'), 2)
  assert.deepEqual(
    all.floors[0].rooms[0].items.map(({ type }) => type),
    ['stove', 'sink', 'counter', 'fridge'],
  )
  assert.equal(all.floors[1].rooms[0].items.length, 0)
  assert.deepEqual(project, original)
})

test('changes only the current items collection and retains the complete readable project', () => {
  const { project, ground, kitchen } = fixture()
  const { floors } = clearPlanFurniture(project.floors, { scope: 'project' })
  const [updated] = floors
  const [cleared] = updated.rooms
  assert.strictEqual(cleared.notes, kitchen.notes)
  assert.strictEqual(cleared.openings, kitchen.openings)
  assert.strictEqual(cleared.points, kitchen.points)
  assert.strictEqual(updated.dimensions, ground.dimensions)
  assert.strictEqual(updated.baseline, ground.baseline)
  assert.strictEqual(updated.surveys, ground.surveys)
  assert.doesNotThrow(() => readProject({ ...project, floors }))
  const repeat = clearPlanFurniture(floors, { scope: 'project' })
  assert.equal(repeat.removed, 0)
  assert.equal(repeat.rooms, 0)
  assert.strictEqual(repeat.floors, floors)
})

test('keeps state intact for a missing room, mismatched floor or unsupported scope', () => {
  const { project, ground, studio } = fixture()
  for (const selection of [
    { scope: 'room', floorId: ground.id, roomId: 'missing' },
    { scope: 'room', floorId: ground.id, roomId: studio.id },
    { scope: 'floor', floorId: 'missing' },
    { scope: 'unknown', floorId: ground.id },
  ]) {
    const preview = clearPlanFurniture(project.floors, selection)
    assert.equal(preview.removed, 0)
    assert.strictEqual(preview.floors, project.floors)
  }
})
