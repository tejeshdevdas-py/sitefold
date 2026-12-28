import test from 'node:test'
import assert from 'node:assert/strict'
import { newFloor, room, readProject, item } from '../src/model.js'
import { rect, area } from '../src/geometry.js'
import { optionsFor, interpret, partitions } from '../src/proposals.js'

test('space planning trades actual available area between two rooms', () => {
  const r = room('office', rect(0, 0, 4, 4)),
    f = newFloor('Level', [r, room('kitchen', rect(4, 0, 4, 4))])
  const alternatives = partitions(f, r, 0.4)
  assert.equal(alternatives.length, 2)
  const next = interpret('move wall 2 out by 40 cm', f, r).floor
  assert.equal(next.rooms[0].points[1].x, 4.4)
  assert.equal(next.rooms[1].points[0].x, 4.4)
  assert.equal(
    next.rooms.reduce((n, r) => n + area(r.points), 0),
    32,
  )
  assert.equal(r.points[1].x, 4)
  readProject({ floors: [next] })
  assert.throws(() => interpret('move wall 2 by 8 m', f, r))
})

test('offline assistant only returns supported proposals and keeps stair links', () => {
  const r = room('living', rect(0, 0, 7, 5)),
    f = newFloor('L', [r])
  r.items = [item('stairs', 2, 1.2), item('chair', 4, 3)]
  const empty = interpret('clear the furniture', f, r).floor.rooms[0]
  assert.deepEqual(empty.items, [r.items[0]])
  assert.equal(r.items.length, 2)
  assert.equal(interpret('change flooring to slate', f, r).floor.rooms[0].finish, 'slate')
  assert.equal(interpret('set ceiling height to 3100 mm', f, r).floor.rooms[0].height, 3.1)
  assert.equal(interpret('put a window on wall 2', f, r).floor.rooms[0].openings[0].edge, 1)
  assert.throws(() => interpret('order a replacement roof', f, r))
  assert.throws(() => interpret('do not clear the furniture', f, r))
  assert.throws(() => interpret('move wall 1 by 10', f, r))
})

test('design suggestions obey the specified budget and differ spatially', () => {
  const r = room('bedroom', rect(0, 0, 5, 4)),
    f = newFloor('Level', [r])
  const variants = optionsFor(f, r, 900, 300)
  assert.ok(variants.length >= 2)
  assert.ok(variants.every((s) => s.cost <= 900 && s.room.items.length && s.free > 0))
  assert.notDeepEqual(
    variants[0].room.items.map((i) => i.x + ',' + i.y),
    variants[1].room.items.map((i) => i.x + ',' + i.y),
  )
  assert.equal(r.items.length, 0)
  assert.throws(() => optionsFor(f, r, 50, 300))
})
