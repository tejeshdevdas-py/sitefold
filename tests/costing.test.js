import test from 'node:test'
import assert from 'node:assert/strict'
import { rect } from '../src/geometry.js'
import {
  blankEstimate,
  breakdown,
  estimateCSV,
  lineCost,
  newLine,
  sampleEstimate,
  takeoff,
  templates,
  total,
  validateEstimate,
} from '../src/costing.js'

function plan() {
  const a = {
    id: 'a',
    name: 'Living room',
    points: rect(0, 0, 4, 3),
    height: 2.5,
    openings: [
      { type: 'door', edge: 1, t: 0.5, width: 1 },
      { type: 'passage', edge: 3, t: 0.5, width: 1.5 },
      { type: 'window', edge: 0, t: 0.5, width: 2 },
    ],
  }
  const b = { id: 'b', name: 'Den', points: rect(4, 0, 2, 3), height: 2.5, openings: [] }
  const c = { id: 'c', name: 'Office', points: rect(0, 0, 2, 2), height: 3, openings: [] }
  const floors = [
    { id: 'f', name: 'Ground', rooms: [a, b] },
    { id: 'g', name: 'Upper', rooms: [c] },
  ]
  return { name: 'House', floors, estimate: blankEstimate() }
}

function line(rule, changes = {}) {
  return { ...newLine({ title: rule, rule }), rate: 10, ...changes }
}

test('one quote can mix project, floor, room and manual scopes', () => {
  const p = plan()
  p.estimate.items = [
    line('floor'),
    line('ceiling', { scope: 'floor:f' }),
    line('volume', { scope: 'room:b' }),
    line('manual', { quantity: 3 }),
  ]
  assert.deepEqual(
    breakdown(p).items.map((i) => i.quantity),
    [22, 18, 15, 3],
  )
  assert.equal(total(p), 580)
})

test('scope and geometry caches share a floor measurement across rooms, ceilings and repeated lines', () => {
  const p = plan()
  const room = p.floors[0].rooms[0]
  let reads = 0
  const points = room.points
  Object.defineProperty(room, 'points', {
    get() {
      ++reads
      return points
    },
  })
  const measure = takeoff(p.floors)
  assert.equal(measure(line('floor')).base, 22)
  assert.equal(measure(line('floor', { scope: 'room:a' })).base, 12)
  assert.equal(measure(line('ceiling', { scope: 'floor:f' })).base, 18)
  const metric = line('floor')
  for (let i = 0; i < 500; ++i) assert.equal(measure(metric).base, 22)
  assert.equal(reads, 1)
  points[1].x = points[2].x = 3
  assert.equal(takeoff(p.floors)(metric).base, 19)
})

test('room B deducts the opening owned by room A from its wall paint', () => {
  const p = plan()
  assert.equal(lineCost(p.floors, line('walls', { scope: 'room:b' })).base, 22.9)
  assert.equal(lineCost(p.floors, line('walls', { scope: 'room:a' })).base, 27.35)
})

test('trim skips doors and walk-throughs on both faces but continues under windows', () => {
  const p = plan()
  assert.equal(lineCost(p.floors, line('perimeter')).base, 32)
  assert.equal(lineCost(p.floors, line('trim')).base, 28.5)
  assert.equal(lineCost(p.floors, line('trim', { scope: 'room:b' })).base, 9)
})

test('count a shared door once project-wide and make it discoverable from either room', () => {
  const p = plan()
  for (const scope of ['all', 'floor:f', 'room:a', 'room:b']) {
    assert.equal(lineCost(p.floors, line('doors', { scope })).quantity, 1)
  }
  assert.equal(lineCost(p.floors, line('doors', { scope: 'floor:g' })).quantity, 0)
})

test('windows do not include passages or doors and order whole spares', () => {
  const p = plan()
  assert.equal(lineCost(p.floors, line('windows')).quantity, 1)
  assert.equal(lineCost(p.floors, line('windows', { scope: 'room:b' })).quantity, 0)
  assert.equal(lineCost(p.floors, line('windows', { waste: 5 })).quantity, 2)
})

test('boxes apply waste before rounding up and price the boxes', () => {
  const item = lineCost(plan().floors, line('floor', { coverage: 2.4, waste: 10, rate: 18.5 }))
  assert.equal(item.base, 22)
  assert.equal(item.billUnit, 'box')
  assert.equal(item.quantity, 11)
  assert.equal(item.amount, 203.5)
})

test('decimal coverage does not buy an extra box at an exact boundary', () => {
  const p = plan()
  const item = line('floor', { scope: 'room:a', coverage: 2.2, waste: 10 })
  assert.equal(lineCost(p.floors, item).quantity, 6)
  assert.equal(lineCost(p.floors, { ...item, coverage: 2.199 }).quantity, 7)
})

test('billing units are independent of plan view units and preserve mixed rates', () => {
  const p = plan()
  p.estimate.items = [
    newLine(templates[0], 'ft'),
    line('perimeter', { unit: 'ft' }),
    line('volume', { unit: 'ft³' }),
    line('floor'),
  ]
  assert.deepEqual(
    breakdown(p).items.map((i) => i.base),
    [236.81, 104.99, 2012.94, 22],
  )
  assert.equal(total({ ...p, units: 'ft' }), total({ ...p, units: 'm' }))
})

test('unlabeled rooms are usable and deleted rooms or floors stay excluded until reassigned', () => {
  const p = plan()
  const { estimate, floors } = p
  floors[0].name = floors[0].rooms[0].name = ''
  estimate.items = [line('floor', { scope: 'floor:f' }), line('manual', { scope: 'room:a' })]
  assert.equal(total(p), 190)
  assert.equal(breakdown(p).items[1].scopeName, 'Unnamed floor / Unnamed room')
  floors.shift()
  assert.equal(breakdown(p).missing, 2)
  assert.equal(total(p), 0)
  assert.throws(() => estimateCSV(p), /removed/)
  for (const item of estimate.items) item.scope = 'floor:g'
  assert.equal(total(p), 50)
})

test('money is rounded per item, with a single tax rounding and tax-exempt labor', () => {
  const p = plan()
  const item = line('manual', { rate: 0.1 })
  p.estimate.taxRate = 0.01
  p.estimate.items = [...Array(500).fill(item)]
  assert.equal(total(p), 50.01)
  p.estimate.items = [
    line('manual', { quantity: 0.5, rate: 2.01 }),
    line('manual', { taxable: false, rate: 80 }),
  ]
  p.estimate.taxRate = 7.5
  const result = breakdown(p)
  assert.equal(result.taxable, 1.01)
  assert.equal(result.tax, 0.08)
  assert.equal(result.total, 81.09)
})

test('JSON import preserves valid estimates and repairs malformed numbers, IDs and date', () => {
  const sample = sampleEstimate(plan().floors)
  assert.deepEqual(validateEstimate(JSON.parse(JSON.stringify(sample))), sample)
  const broken = line('manual', {
    scope: 'bad',
    rate: Infinity,
    taxable: false,
    coverage: 12,
    unit: 'bad',
    quantity: -1,
  })
  const clean = validateEstimate({
    currency: 'bad',
    taxRate: 999,
    issued: '2021-02-29',
    items: [broken, broken, { ...broken, id: '<div>' }, { rule: 'constructor' }, null],
  })
  assert.equal(clean.currency, 'USD')
  assert.notEqual(clean.issued, '2021-02-29')
  assert.equal(clean.taxRate, 100)
  assert.equal(new Set(clean.items.map((i) => i.id)).size, 3)
  assert.ok(
    clean.items.every(
      (i) => /^[\w-]+$/.test(i.id) && !i.rate && !i.quantity && !i.coverage && i.unit === 'each',
    ),
  )
  assert.equal(breakdown({ ...plan(), estimate: clean }).missing, 3)
})

test('CSV preserves billing units, literal formulas, quotes and multiline notes', () => {
  const p = plan()
  p.name = '  =1+1'
  p.estimate.notes = 'He said "yes"\nMore'
  p.estimate.items = [line('floor', { title: '@sample', coverage: 2.4, rate: 3 })]
  const csv = estimateCSV(p)
  assert.ok(csv.includes("'  =1+1"))
  assert.ok(csv.includes("'@sample"))
  assert.ok(csv.includes('He said ""yes""\nMore'))
  assert.ok(csv.includes('22,"m²",0,2.4,10,"box",3,"Yes",30'))
  assert.ok(csv.includes('"Total",30'))
})
