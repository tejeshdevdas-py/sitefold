import test from 'node:test'
import assert from 'node:assert/strict'
import { alignedStairs, alignStoreys, transformFloor } from '../src/stairAlignment.js'
import { item, newFloor, newProject, readProject, room } from '../src/model.js'
import { area, openingLine, pt, rect } from '../src/geometry.js'
import { compareLayouts } from '../src/comparison.js'
import { snapshot } from '../src/renovation.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' should equal ' + b)
function nearPoint(a, b) {
  near(a.x, b.x)
  near(a.y, b.y)
}
const stair = (x = 3, y = 2, angle = 0, extra = {}) => ({
  ...item('stairs', x, y, angle, 3.2, 1),
  ...extra,
})
function level(markers = [stair()], plan = rect(0, 0, 14, 9)) {
  const r = room('hall', plan)
  r.items = markers
  return newFloor('Level', [r])
}
const reload = (floors) =>
  readProject(JSON.parse(JSON.stringify({ ...newProject('Court'), floors }))).floors

test('A 90° turn carries the scanned plan, image origin, text, fixtures and saved layout together', () => {
  const lower = level([stair(7, 4, 0, { stairRole: 'up' })])
  const upper = level(
    [stair(2, 3, 90, { stairRole: 'down' }), item('chair', 4, 3, 15)],
    rect(0, 0, 9, 14),
  )
  const r = upper.rooms[0]
  r.label = pt(5, 2)
  r.notes = [{ id: 'survey', x: 1, y: 5, title: 'Vent', text: 'Wall', photo: '', status: 'Open' }]
  r.openings = [{ id: 'portal', type: 'door', width: 1, edge: 0, t: 0.5, flip: true }]
  upper.dimensions = [{ id: 'len', a: pt(0, 0), b: pt(9, 0) }]
  upper.underlay = {
    src: 'data:image/png;base64,AAAA',
    x: -2,
    y: 1,
    w: 12,
    h: 16,
    angle: 5,
    hidden: true,
  }
  upper.baseline = snapshot(upper, 'Before', 1234)
  const original = structuredClone([lower, upper])
  const { floors, steps, ready } = alignStoreys([lower, upper])
  assert.equal(ready, true)
  assert.equal(floors[0], lower)
  assert.deepEqual([lower, upper], original)
  const picked = steps[0].selected
  assert.equal(picked, steps[0].options[0])
  assert.equal(picked.turn, -90)
  assert.equal(picked.dx, 4)
  assert.equal(picked.dy, 6)
  const top = floors[1],
    out = top.rooms[0]
  assert.deepEqual(top.underlay, { ...upper.underlay, x: 5, y: 8, angle: 275 })
  assert.deepEqual(top.dimensions, [{ id: 'len', a: pt(4, 6), b: pt(4, -3) }])
  assert.deepEqual(out.label, pt(6, 1))
  assert.deepEqual(out.notes, [{ ...r.notes[0], x: 9, y: 5 }])
  assert.deepEqual(out.items[1], { ...r.items[1], x: 7, y: 2, angle: 285 })
  assert.deepEqual(out.openings, r.openings)
  nearPoint(openingLine(out, out.openings[0])[0], pt(4, 2))
  near(area(out.points), area(r.points))
  assert.deepEqual(compareLayouts(top.baseline, top).rooms, [])
  assert.deepEqual(top.baseline.dimensions, top.dimensions)
  assert.deepEqual(reload(floors), floors)
  assert.equal(alignStoreys(floors).floors[1], top)
})

test('Successive flights can occupy opposite sides of the floor and have different bearings', () => {
  const up = { stairRole: 'up' },
    down = { stairRole: 'down' }
  const ground = level([stair(3, 2, 27, up)])
  const first = level([stair(3, 2, 27, down), stair(11, 5, 120, up)])
  const second = level([stair(11, 5, 120, down)])
  for (let turn = 0; turn < 360; turn += 5) {
    const moved = [
      ground,
      transformFloor(first, { turn, dx: -43, dy: 19 }),
      transformFloor(second, { turn: 103 - turn * 2, dx: 146, dy: -24 }),
    ]
    const { ready, floors, steps } = alignStoreys(moved)
    assert.equal(ready, true)
    assert.equal(steps.length, 2)
    for (let i = 1; i < 3; i++) {
      const expected = ground.rooms[0].points
      floors[i].rooms[0].points.forEach((p, j) => nearPoint(p, expected[j]))
      assert.deepEqual(alignedStairs(floors[i - 1], floors[i]), steps[i - 1].selected.pairs)
    }
    assert.equal(alignedStairs(floors[0], floors[2]).length, 0)
    assert.deepEqual(reload(floors), floors)
  }
})

test('An unsigned scan on a symmetric footprint requires review and keeps later choices stable', () => {
  const centre = () => level([stair(7, 4.5, 0, { stairUncertain: true })])
  const levels = [centre(), centre(), centre()]
  const preview = alignStoreys(levels)
  assert.equal(preview.ready, false)
  assert.ok(preview.steps.every((s) => s.ambiguous && s.options.length === 2 && !s.confirmed))
  const choices = Object.fromEntries(
    preview.steps.map((s) => [s.upperId, s.options.find((o) => o.reversed).key]),
  )
  const { ready, steps, floors } = alignStoreys(levels, choices)
  assert.equal(ready, true)
  assert.ok(
    steps.every((s) => s.confirmed && s.selected.reversed && s.selected.key === choices[s.upperId]),
  )
  nearPoint(floors[1].rooms[0].points[0], pt(14, 9))
  nearPoint(floors[2].rooms[0].points[0], pt(0, 0))
  assert.equal(alignedStairs(floors[0], floors[1]).length, 1)
  assert.equal(alignStoreys(levels, { ...choices, [levels[1].id]: 'stale' }).ready, false)
})

test('An offset stair and matching external outlines resolve the 180° axis of a scanned flight', () => {
  const lower = level()
  const upper = transformFloor(level([stair(3, 2, 180, { stairUncertain: true })]), {
    turn: 28.2,
    dx: 55,
    dy: -42,
  })
  const { ready, steps, floors } = alignStoreys([lower, upper])
  assert.equal(ready, true)
  const best = steps[0].selected
  assert.equal(best.reversed, true)
  assert.ok(best.outlineFit > 0.999)
  near(best.turn, -28.2)
  nearPoint(floors[1].rooms[0].points[0], pt(0, 0))
})

test('Opposing confirmed arrows and matching outlines trigger a choice between physical placements', () => {
  const lower = level()
  const upper = level([stair(3, 2, 180)])
  const preview = alignStoreys([lower, upper])
  assert.equal(preview.ready, false)
  const reverse = preview.steps[0].options.find((o) => o.reversed)
  const fixed = alignStoreys([lower, upper], { [upper.id]: reverse.key })
  assert.equal(fixed.ready, true)
  assert.equal(fixed.steps[0].selected.turn, 0)
})

test('Two stair centres constrain the bearing when independent axes disagree by several degrees', () => {
  const lower = level([stair(2, 2), stair(12, 6)])
  const surveyed = level([stair(2.04, 2, 4), stair(11.98, 6, -3)])
  const upper = transformFloor(surveyed, { turn: 41.5, dx: 32, dy: 44 })
  const result = alignStoreys([lower, upper])
  assert.equal(result.ready, true)
  const best = result.steps[0].selected
  assert.equal(best.pairs.length, 2)
  assert.ok(best.residual < 0.04)
  assert.ok(Math.abs(best.turn + 41.5) < 0.2)
  assert.deepEqual(alignedStairs(...result.floors), best.pairs)
  near(area(result.floors[1].rooms[0].points), 126)
})

test('A repeated shaft never links to two flights and an indistinguishable choice blocks automatic use', () => {
  const lower = level([stair(3, 2), stair(11, 2)])
  const upper = level([stair(7, 2)])
  const preview = alignStoreys([lower, upper])
  assert.equal(preview.ready, false)
  assert.ok(preview.steps[0].ambiguous)
  const alternate = preview.steps[0].options.find(
    (o) => o.lowerItemId === lower.rooms[0].items[1].id && !o.reversed,
  )
  const pick = alignStoreys([lower, upper], { [upper.id]: alternate.key })
  assert.equal(pick.ready, true)
  nearPoint(pick.floors[1].rooms[0].items[0], pt(11, 2))
  const duplicate = level([stair(3.1, 2), stair(3, 2)])
  assert.deepEqual(alignedStairs(lower, duplicate), [
    { lowerItemId: lower.rooms[0].items[0].id, upperItemId: duplicate.rooms[0].items[1].id },
  ])
})

test('Only compatible, colocated flights with a common axis create openings in a stacked model', () => {
  const lower = level()
  const n = (...args) => alignedStairs(lower, level([stair(...args)])).length
  assert.equal(n(3.2, 2, 187, { w: 3.58, d: 1.12 }), 1)
  assert.equal(n(3.201, 2, 180), 0)
  assert.equal(n(3, 2, 172), 0)
  assert.equal(n(3, 2, 0, { d: 1.13 }), 0)
  assert.equal(n(3, 2, 0, { w: 3.6 }), 0)
  assert.equal(n(3, 2, 0, { stairRole: 'up' }), 0)
  assert.equal(alignedStairs(level([stair(3, 2, 0, { stairRole: 'down' })]), level()).length, 0)
  assert.equal(alignedStairs(level([stair(30, 2)]), level([stair(30, 2)])).length, 0)
})

test('Missing floors, missing directions, mismatched sizes and excessive marker counts stay blocked', () => {
  assert.equal(alignStoreys([]).ready, false)
  assert.equal(alignStoreys([level()]).ready, false)
  for (const middle of [
    newFloor('Empty'),
    level([item('desk', 3, 2)]),
    level([stair(3, 2, 0, { stairRole: 'up' })]),
    level([stair(3, 2, 0, { w: 5.2 })]),
    level([stair(2, 2, NaN)]),
    level(Array.from({ length: 13 }, () => stair())),
  ]) {
    const { ready, steps, floors } = alignStoreys([level(), middle, level()])
    assert.equal(ready, false)
    assert.equal(steps[0].selected, null)
    assert.equal(steps[0].options.length, 0)
    assert.ok(steps[0].reason)
    assert.equal(floors[1], middle)
  }
})

test('A move beyond project coordinate limits cannot silently create an unreadable backup', () => {
  const top = transformFloor(level(), { dx: -500 })
  top.dimensions.push({ id: 'outside', a: pt(9900, 99), b: pt(9901, 99) })
  const result = alignStoreys([level(), top])
  assert.equal(result.ready, false)
  assert.match(result.steps[0].reason, /outside/)
  assert.equal(result.floors[1], top)
})
