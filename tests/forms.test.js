import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3, Raycaster, Vector3 } from 'three'
import { area, openingLine, pt, rect, validPoly } from '../src/geometry.js'
import { newFloor, newProject, readProject, room } from '../src/model.js'
import { buildForm, disposeForm } from '../src/formGeometry.js'
import {
  applyArcWall,
  formDefaults,
  packFormSettings,
  stairSite,
  unpackFormSettings,
} from '../src/formPlan.js'

const near = (a, b, error = 1e-5) => assert.ok(Math.abs(a - b) <= error, [a, b].join(' ≠ '))

function study(points = rect(10, 4, 6, 4)) {
  const measured = room('living', points)
  const floor = newFloor('Ground floor', [measured])
  return { measured, floor, defaults: formDefaults(measured, floor) }
}

function hit(group, origin, direction) {
  group.updateMatrixWorld(true)
  return new Raycaster(new Vector3(...origin), new Vector3(...direction)).intersectObjects(
    group.children,
  )
}

test('arc wall uses the wall chord, measured height, and specified bow', () => {
  const { measured, defaults } = study()
  const { group, metrics } = buildForm(measured, 'arc', {
    ...defaults.arc,
    edge: 0,
    rise: 1,
    thickness: 0.2,
  })
  const box = new Box3().setFromObject(group)
  near(box.max.y, measured.height)
  near(box.min.z, 2.9)
  near(Object.fromEntries(metrics)['Arc radius'], 5)
  near(Object.fromEntries(metrics)['Wall span'], 6)
  assert.ok(hit(group, [13, 1, 0], [0, 0, 1]).length)
  disposeForm(group)
})

test('arched wall leaves an actual open passage and preserves masonry above the crown', () => {
  const { measured, defaults } = study()
  const settings = { ...defaults.arch, edge: 0, width: 2, position: 50, sill: 0, rise: 0.5, jamb: 1.5 }
  const { group } = buildForm(measured, 'arch', settings)
  assert.equal(hit(group, [13, 1, 0], [0, 0, 1]).length, 0)
  assert.ok(hit(group, [13, 2.2, 0], [0, 0, 1]).length)
  assert.ok(hit(group, [11, 1, 0], [0, 0, 1]).length)
  assert.throws(() => buildForm(measured, 'arch', { ...settings, position: 5 }), /wall at both sides/)
  const raised = buildForm(measured, 'arch', { ...settings, sill: 0.5 }).group
  assert.ok(hit(raised, [13, 0.2, 0], [0, 0, 1]).length)
  assert.equal(hit(raised, [13, 1, 0], [0, 0, 1]).length, 0)
  disposeForm(group)
  disposeForm(raised)
})

test('barrel vault follows a concave outline and springs from the measured ceiling', () => {
  const { measured, defaults } = study([pt(0, 0), pt(6, 0), pt(6, 2), pt(2, 2), pt(2, 4), pt(0, 4)])
  const { group, metrics } = buildForm(measured, 'vault', {
    ...defaults.vault,
    edge: 0,
    rise: 1,
    thickness: 0.12,
  })
  const box = new Box3().setFromObject(group)
  near(box.min.y, measured.height)
  near(box.max.y, measured.height + 1.12)
  near(Object.fromEntries(metrics)['Clear span'], 4)
  assert.ok(hit(group, [1, 8, 3], [0, -1, 0]).length)
  assert.equal(hit(group, [4, 8, 3], [0, -1, 0]).length, 0)
  disposeForm(group)
})

test('spiral stair rises in separate treads inside the selected footprint', () => {
  const { measured, defaults } = study()
  const site = stairSite(measured)
  const { group, metrics } = buildForm(
    measured,
    'spiral',
    {
      ...defaults.spiral,
      diameter: 2,
      height: 3,
      steps: 15,
      sweep: 300,
      direction: 'counterclockwise',
    },
    site,
  )
  const stairs = group.children.filter((mesh) => mesh.name.startsWith('Tread'))
  assert.equal(stairs.length, 15)
  stairs.forEach((mesh, i) => near(new Box3().setFromObject(mesh).max.y, (i + 1) * 0.2))
  near(Object.fromEntries(metrics)['Riser height'], 0.2)
  assert.throws(
    () => buildForm(measured, 'spiral', { ...defaults.spiral, diameter: site.diameter + 0.1 }),
    /fits/,
  )
  disposeForm(group)
})

test('applying an arc preserves wall endpoints and unrelated openings through project reload', () => {
  const { measured, floor, defaults } = study()
  measured.openings = [
    { id: 'exit-from-other-wall', edge: 1, width: 0.9, t: 0.4, type: 'door', flip: false },
  ]
  const originalOpening = openingLine(measured, measured.openings[0])
  const edited = applyArcWall(floor, measured.id, { ...defaults.arc, edge: 0, rise: 0.7 })
  const next = edited.floor.rooms[0]
  assert.equal(measured.points.length, 4)
  assert.deepEqual(next.points[0], measured.points[0])
  assert.deepEqual(next.points[edited.segments], measured.points[1])
  assert.ok(area(next.points) > area(measured.points))
  assert.ok(validPoly(next.points))
  const backup = newProject('Forms')
  backup.floors = [edited.floor]
  const reloaded = readProject(JSON.parse(JSON.stringify(backup))).floors[0].rooms[0]
  assert.deepEqual(reloaded.points, next.points)
  assert.deepEqual(openingLine(reloaded, reloaded.openings[0]), originalOpening)
  const last = applyArcWall(floor, measured.id, { ...defaults.arc, edge: 3, rise: 0.7 })
  assert.ok(validPoly(last.floor.rooms[0].points))
  assert.deepEqual(openingLine(last.floor.rooms[0], last.floor.rooms[0].openings[0]), originalOpening)
})

test('applying geometry refuses shared walls, T-junctions, overlaps, openings and stranded notes', () => {
  const { measured, floor, defaults } = study()
  const settings = { ...defaults.arc, edge: 0, rise: 0.8 }
  floor.rooms.push(room('other', rect(11, 2, 3, 2)))
  assert.throws(() => applyArcWall(floor, measured.id, settings), /meets another room/)
  floor.rooms[1] = room('other', [pt(12, 4), pt(11, 3), pt(13, 3)])
  assert.throws(() => applyArcWall(floor, measured.id, settings), /meets another room/)
  floor.rooms[1] = room('other', rect(12, 2, 2, 1.8))
  assert.throws(() => applyArcWall(floor, measured.id, settings), /cannot overlap/)
  floor.rooms.pop()
  measured.openings = [{ id: 'conflict', edge: 0, width: 0.9, t: 0.4, type: 'door', flip: false }]
  assert.throws(() => applyArcWall(floor, measured.id, settings), /doors and windows/)
  measured.openings = []
  measured.notes.push({ x: 13, y: 4.05 })
  assert.throws(
    () => applyArcWall(floor, measured.id, { ...settings, direction: 'inward' }),
    /note outside/,
  )
})

test('portable settings keep canonical metres and reject missing parameters', () => {
  const { defaults } = study()
  const settings = { ...defaults.vault, rise: 0.6 }
  assert.deepEqual(unpackFormSettings(packFormSettings('vault', settings), defaults), {
    kind: 'vault',
    settings,
  })
  assert.throws(() => unpackFormSettings(packFormSettings('vault', {}), defaults), /missing or invalid/)
})
