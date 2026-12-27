import test from 'node:test'
import assert from 'node:assert/strict'
import { rect } from '../src/geometry.js'
import { blankEstimate, breakdown, newLine } from '../src/costing.js'
import { estimateDelta } from '../src/estimateDelta.js'

const room = (id, size) => ({ id, name: id, points: rect(0, 0, size, 1), height: 2.5, openings: [] })
const line = (scope, fields = {}) => ({
  ...newLine({ title: 'Tiles', rule: 'floor' }),
  scope,
  rate: 2,
  ...fields,
})
function fixture(...items) {
  const floor = {
    id: 'a',
    name: 'Lower',
    rooms: [room('studio', 5)],
    baseline: { rooms: [room('studio', 3)] },
  }
  const upper = {
    id: 'b',
    name: 'Upper',
    rooms: [room('loft', 2)],
    baseline: { rooms: [room('loft', 100)] },
  }
  const project = {
    floors: [floor, upper],
    estimate: { ...blankEstimate(), currency: 'CAD', taxRate: 7.5, items },
  }
  return { project, floor }
}

test('only reprice the selected floor using current project, floor, room and manual lines', () => {
  const { project, floor } = fixture(
    line('all'),
    line('floor:a', { rate: 3, taxable: false }),
    line('room:studio', { rate: 1 }),
    line('room:loft'),
    line('all', { rule: 'manual', quantity: 2, unit: 'hour' }),
  )
  const copy = structuredClone(project)
  const delta = estimateDelta(project, floor)
  assert.equal(delta.currency, 'CAD')
  assert.equal(delta.before, 31.58)
  assert.equal(delta.now, 44.03)
  assert.equal(delta.now, breakdown(project).total)
  assert.equal(delta.tax, 0.45)
  assert.equal(delta.total, 12.45)
  assert.deepEqual(
    delta.lines.map((l) => [l.before, l.now, l.delta]),
    [
      [3, 5, 6],
      [5, 7, 4],
      [3, 5, 2],
    ],
  )
  assert.deepEqual(project, copy)
})

test('round boxes after waste across all floors, including when a layout shrinks', () => {
  const { project, floor } = fixture(line('all', { coverage: 3, waste: 10, rate: 3.25 }))
  const result = estimateDelta(project, floor)
  assert.equal(result.lines[0].unit, 'box')
  assert.equal(result.lines[0].before, 2)
  assert.equal(result.lines[0].now, 3)
  floor.rooms = [room('studio', 0.5)]
  // Tax rounds on each complete quote. The third box adds 24 cents in tax,
  // while going down to a single box saves 25 cents.
  assert.equal(result.total, 3.49)
  assert.equal(estimateDelta(project, floor).total, -3.5)
  floor.rooms = [room('studio', 2)]
  assert.deepEqual(estimateDelta(project, floor).lines, [])
})

test('never present a missing room on either side as a saving or an increase', () => {
  const { project, floor } = fixture(
    line('room:old'),
    line('room:new'),
    line('floor:removed'),
    line('all'),
  )
  floor.rooms.push(room('new', 1))
  floor.baseline.rooms.push(room('old', 1))
  const result = estimateDelta(project, floor)
  assert.equal(result.total, null)
  assert.equal(result.now, undefined)
  assert.deepEqual(
    result.missing.map((l) => l.layout),
    ['the current layout', 'the saved layout', 'both layouts'],
  )
})

test('empty estimates and unavailable baselines produce no comparison', () => {
  const { project, floor } = fixture()
  assert.equal(estimateDelta(project, floor), null)
  project.estimate.items.push(line('all'))
  assert.equal(estimateDelta(project, { ...floor, id: 'removed' }), null)
  delete floor.baseline
  assert.equal(estimateDelta(project, floor), null)
})
