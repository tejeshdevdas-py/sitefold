import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeScans } from '../src/mergeScans.js'
import { packScans, readScans, unpackScans } from '../src/scanBundle.js'
import { sampleFloor } from '../src/sampleFloor.js'
import { area, bounds, rect, edges, pt } from '../src/geometry.js'
import { newProject, readProject } from '../src/model.js'

function box(name, x = 0, y = 0, w = 4, d = 3) {
  const floor = rect(x, y, w, d)
  return {
    format: 'sitefold-lidar',
    version: 1,
    units: 'm',
    name,
    floors: [floor],
    walls: edges(floor).map(([a, b]) => ({ a, b, height: 2.7, confidence: 'high' })),
    openings: [],
    objects: [],
  }
}
const file = (raw) => ({ name: 'room.json', size: 1024, text: async () => JSON.stringify(raw) })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
test('a set of independent files and an exported floor both assemble 66 m² in the right order', async () => {
  const batch = await readScans(sampleFloor.map(file))
  assert.equal(batch.sharedFrame, false)
  assert.deepEqual(await readScans([file(batch)]), batch)
  const { rooms, joins, needsReview, unplaced } = mergeScans(batch.scans, batch)
  assert.deepEqual(unplaced, [])
  assert.equal(needsReview, false)
  assert.deepEqual(
    rooms.map((r) => r.name),
    sampleFloor.map((s) => s.name),
  )
  near(
    rooms.reduce((s, r) => s + area(r.points), 0),
    66,
  )
  assert.equal(
    joins.reduce((n, j) => n + j.duplicates, 0),
    3,
  )
  assert.equal(rooms.flatMap((r) => r.openings).length, 7)
  assert.equal(rooms.flatMap((r) => r.items).length, sampleFloor.flatMap((r) => r.objects).length)
  const p = newProject('Field test')
  p.floors[0].rooms = rooms
  assert.deepEqual(readProject(p).floors[0].rooms, rooms)
})
test('reject mixed coordinate systems, repeated files, malformed batches and unsupported rooms', async () => {
  const group = packScans(sampleFloor, true)
  assert.throws(() => unpackScans([group, sampleFloor[0]]), /tracked/)
  assert.throws(() => unpackScans([{ ...group, sharedFrame: 'true' }]), /Invalid/)
  assert.throws(() => unpackScans([{ ...group, version: 2 }]), /Invalid/)
  assert.throws(() => unpackScans([sampleFloor[0], sampleFloor[0]]), /twice/)
  assert.throws(() => mergeScans([box('outsize', 0, 0, 260)], { sharedFrame: true }), /200/)
  assert.throws(() => unpackScans([sampleFloor[0], { ...sampleFloor[1], units: 'mm' }]), /Room 2/)
  await assert.rejects(readScans(Array(13).fill(file(sampleFloor[0]))), /12/)
})
test('a tracked capture snaps wall thickness but never drags in remote rooms or a repeated footprint', () => {
  const scans = [box('A'), box('B', 4.12), box('C', 8.24), box('Away', 35), box('Copy of first')]
  const batch = unpackScans([packScans(scans, true)])
  const m = mergeScans(scans, batch)
  assert.deepEqual(m.unplaced, [3, 4])
  assert.equal(m.needsReview, true)
  assert.deepEqual(
    m.joins.map((j) => j.method),
    ['wall', 'wall'],
  )
  near(bounds(m.rooms[2].points).x, 8)
  const independent = mergeScans(scans)
  assert.deepEqual(independent.unplaced, [1, 2, 3, 4])
})
test('slide a manual pair along a partial shared wall, rejecting invalid and blocked joins', () => {
  const scans = [box('A'), box('B', 0, 0, 4, 2)]
  const pins = { 1: { target: 0, edge: 3, otherEdge: 1, align: 'start', offset: 0.25 } }
  const m = mergeScans(scans, { pins })
  assert.deepEqual(m.unplaced, [])
  assert.equal(m.joins[0].method, 'manual')
  near(bounds(m.rooms[1].points).x, 4)
  near(bounds(m.rooms[1].points).y, 0.25)
  for (const patch of [
    { offset: 30 },
    { otherEdge: -1 },
    { edge: 9 },
    { align: 'door' },
    { target: 1 },
  ]) {
    const bad = mergeScans(scans, { pins: { 1: { ...pins[1], ...patch } } })
    assert.deepEqual(bad.unplaced, [1])
  }
})
test('equally likely layouts stay distinct and manual opening selection disambiguates them', () => {
  const a = box('A'),
    b = box('B')
  const door = (x) => ({ a: pt(x, 1), b: pt(x, 2), type: 'door', confidence: 'high' })
  a.openings = [door(0), door(4)]
  b.openings = [door(0)]
  const result = mergeScans([a, b])
  assert.equal(result.plans.length, 2)
  assert.ok(result.plans.every((p) => p.needsReview))
  const selected = mergeScans([a, b], {
    pins: { 1: { target: 0, edge: 3, otherEdge: 1, align: 'door' } },
  })
  assert.equal(selected.plans.length, 1)
  assert.equal(selected.needsReview, false)
  near(bounds(selected.rooms[1].points).x, 4)
})
test('a 12 room corridor assembles even when alternating scans are reversed in the file list', () => {
  const set = Array.from({ length: 12 }, (_, i) => box('Room ' + (i + 1), i * 4.08))
  const shuffled = [...set.filter((_, i) => !(i % 2)), ...set.filter((_, i) => i % 2).reverse()]
  const m = mergeScans(shuffled, { sharedFrame: true })
  assert.deepEqual(m.unplaced, [])
  assert.equal(m.joins.length, 11)
  near(bounds(m.rooms.flatMap((r) => r.points)).w, 48)
})
