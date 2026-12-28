import assert from 'node:assert/strict'
import test from 'node:test'
import { room, item, newFloor } from '../src/model.js'
import { rect } from '../src/geometry.js'
import { solar, sunStudy, accessStudy, cutPlan, inspectImage } from '../src/fieldTools.js'

test('solar noon, night and south window lighting from actual openings', () => {
  const r = room('office', rect(0, 0, 5, 4)),
    f = newFloor('Level', [r])
  r.openings.push({ type: 'window', width: 1.6, t: 0.5, edge: 2, id: 'o' })
  const noon = solar(40, 81, 12, 0)
  assert.ok(noon.up > 0.75 && noon.y > 0.62 && Math.abs(noon.x) < 0.001)
  const lit = sunStudy(f, r, noon)
  assert.ok(lit.area > 1 && lit.area < 2.1)
  assert.equal(sunStudy(f, r, solar(40, 81, 0, 0)).area, 0)
  assert.equal(sunStudy(f, r, solar(40, 81, 12, 180)).area, 0)
  f.rooms.push(room('hall', rect(0, 4, 5, 3)))
  assert.equal(sunStudy(f, r, noon).area, 0)
})

test('occupied space splits a clear floor and rugs do not block access', () => {
  const r = room('office', rect(0, 0, 5, 4))
  r.items.push(item('rug', 2.5, 2, 0, 1, 4))
  const open = accessStudy(r, 0.9)
  assert.equal(open.islands, 1)
  r.items.push(item('wardrobe', 2.5, 2, 0, 0.6, 3.8))
  const blocked = accessStudy(r, 0.9)
  assert.equal(blocked.islands, 2)
  assert.ok(blocked.area < open.area)
})

test('reuses cutoffs without inventing stock, permits a rotated rectangle, rejects a bay', () => {
  const r = room('kitchen', rect(0, 0, 3.2, 2))
  const result = cutPlan(r, 0.6, 0.4, 0)
  assert.ok(result.count >= 27 && result.count < 30)
  assert.ok(Math.abs(result.pieces.reduce((a, p) => a + p.w * p.h, 0) - 6400000) < 0.01)
  for (const p of result.pieces) {
    assert.ok(p.x + p.w <= result.width && p.y + p.h <= result.height)
    for (const q of result.pieces.filter((q) => q.stock === p.stock && q !== p)) {
      assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y)
    }
  }
  r.points = r.points.map(({ x, y }) => ({ x: (x - y) * Math.SQRT1_2, y: (y + x) * Math.SQRT1_2 }))
  assert.equal(cutPlan(r, 0.6, 0.4, 0).count, result.count)
  r.points[2].x += 0.1
  assert.throws(() => cutPlan(r, 0.6, 0.4, 0), /rectangular/)
  assert.throws(() => cutPlan(room('other', rect(0, 0, 190, 160)), 0.01, 0.01, 0))
})

test('inspection highlights narrow dark lines and warm patches but stays silent on blank photos', () => {
  const w = 240,
    h = 170,
    data = new Uint8ClampedArray(w * h * 4).fill(210)
  assert.equal(inspectImage({ width: w, height: h, data }).length, 0)
  for (let y = 25; y < 140; y++)
    for (let x = 40; x < 43; x++) data.set([40, 40, 40, 255], (y * w + x) * 4)
  for (let y = 40; y < 90; y++)
    for (let x = 140; x < 202; x++) data.set([145, 101, 63, 255], (y * w + x) * 4)
  const flags = inspectImage({ width: w, height: h, data })
  assert.ok(flags.some((f) => f.x <= 42 && f.y <= 25 && f.h > 80 && f.kind === 'Dark line'))
  assert.ok(flags.some((f) => f.x < 160 && f.y < 55 && f.kind === 'Discoloration'))
})
