import test from 'node:test'
import assert from 'node:assert/strict'
import { buildingLinks, route, linkedData } from '../src/buildingLinks.js'
import { newFloor, room, newProject } from '../src/model.js'
import { rect } from '../src/geometry.js'
import { checkpoint } from '../src/siteVisits.js'

test('building links separate adjoining rooms from routes, including partial shared walls and windows', () => {
  const a = room('living', rect(0, 0, 4, 4)),
    b = room('other', rect(4, 1, 2, 2)),
    c = room('other', rect(6, 1, 2, 2))
  a.openings = [{ edge: 1, type: 'door', t: 0.5, width: 0.75 }]
  c.openings = [{ edge: 3, type: 'window', t: 0.5, width: 1 }]
  const f = newFloor('Ground', [a, b, c])
  let links = buildingLinks([f])
  assert.equal(links.get(b.id).links.length, 2)
  assert.equal(route(links, b.id, a.id).length, 2)
  assert.deepEqual(route(links, b.id, a.id, 0.8), [])
  assert.deepEqual(route(links, a.id, c.id), [])
  c.openings[0].type = 'passage'
  links = buildingLinks([f])
  assert.deepEqual(
    route(links, a.id, c.id).map((s) => s.id),
    [a.id, b.id, c.id],
  )
  const p = newProject('Demo')
  f.surveys = [checkpoint(f, 'Today')]
  p.estimate.items = [
    { scope: 'room:' + a.id },
    { scope: 'room:' + b.id },
    { scope: 'finish:oak' },
    { scope: 'floor:' + f.id },
  ]
  const related = linkedData(p, links.get(a.id))
  assert.equal(related.lines.length, 3)
  assert.equal(related.visits[0].name, 'Today')
})
test('building links traverse only connected stair openings', () => {
  const rooms = [0, 1].map((i) => {
    const r = room('other', rect(0, 0, 5, 4))
    r.items = [
      { id: 's' + i, x: 2, y: 2, type: 'stairs', w: 3, d: 1, angle: 0, stairRole: i ? 'down' : 'up' },
    ]
    return r
  })
  const floors = rooms.map((r, i) => newFloor('Floor ' + i, [r]))
  assert.equal(route(buildingLinks(floors), rooms[0].id, rooms[1].id)[0].type, 'stairs')
  rooms[1].items[0].y = 3
  assert.deepEqual(route(buildingLinks(floors), rooms[0].id, rooms[1].id), [])
})
