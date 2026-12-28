import test from 'node:test'
import assert from 'node:assert/strict'
import { arPreview } from '../src/arPreview.js'
import { rect } from '../src/geometry.js'
import { room } from '../src/model.js'

test('AR uses the same frame and clipped shared openings, with no notes, images or private IDs', () => {
  const a = room('living', rect(-2, -3, 4, 3), 'Lounge'),
    b = room('kitchen', rect(2, -4, 4, 6), 'Kitchen')
  a.notes = [{ title: 'Secret', photo: 'private' }]
  a.items = [{ id: 'secret', type: 'chair', x: 1, y: -2, w: 0.5, d: 0.5, angle: 90 }]
  b.openings = [{ edge: 3, type: 'door', t: 0.6, width: 1 }]
  const data = arPreview({ rooms: [a, b] }, a.id, { name: 'Earlier', rooms: [{ ...a, height: 2.9 }] })
  assert.equal(data.baseline.room.height, 2.9)
  assert.deepEqual(data.current.points, a.points)
  assert.equal(data.current.openings.length, 1)
  assert.equal(data.current.openings[0].edge, 1)
  assert.ok(Math.abs(data.current.openings[0].width - 1) < 1e-8)
  assert.equal(data.current.items[0].angle, 90)
  for (const key of [a.id, 'secret', 'private', 'photo', 'notes'])
    assert.ok(!JSON.stringify(data).toLowerCase().includes(key))
  assert.equal(arPreview({ rooms: [a] }, a.id, { rooms: [b] }).baseline, undefined)
})
