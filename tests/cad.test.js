import test from 'node:test'
import assert from 'node:assert/strict'
import { exportDXF, exportIFC } from '../src/cad.js'
import { item, newFloor, newProject, room, sample } from '../src/model.js'
import { pt, rect } from '../src/geometry.js'

// Inspect the exported tag stream, not the writer's intermediate values.
function records(file) {
  assert.match(file, /^[\x20-\x7e\r\n]*$/)
  assert.ok(file.endsWith('0\r\nEOF\r\n'))
  const lines = file.split('\r\n').slice(0, -1)
  assert.equal(lines.length % 2, 0)
  const rows = []
  let section
  for (let i = 0; i < lines.length; i += 2) {
    const code = Number(lines[i]),
      value = lines[i + 1]
    assert.ok(Number.isInteger(code))
    if (code === 0) {
      if (value === 'SECTION') section = lines[i + 3]
      rows.push({ type: value, section, tags: [] })
    }
    rows.at(-1).tags.push([code, value])
  }
  return rows
}
const values = (record, code) => record.tags.filter(([key]) => key === code).map(([, value]) => value)
const value = (record, code) => values(record, code)[0]
const numeric = (record, code) => Number(value(record, code))
const query = (rows, layer, type) =>
  rows.filter((r) => r.section === 'ENTITIES' && value(r, 8) === layer && (!type || r.type === type))
const opening = (type, edge, t = 0.5, width = 1, flip = false) => ({ type, edge, t, width, flip })

test('DXF uses mm and right-handed coordinates regardless of the annotation unit', () => {
  const floor = newFloor('Main', [room('living', rect(-1, 1, 4, 3))])
  const imperial = exportDXF(floor, 'ft')
  assert.match(imperial, /\$INSUNITS\r\n70\r\n4\r\n/)
  const rows = records(imperial)
  const walls = query(rows, 'A-WALL')
  assert.equal(walls.length, 4)
  assert.deepEqual(walls, query(records(exportDXF(floor, 'm')), 'A-WALL'))
  assert.ok(
    walls.some((r) => numeric(r, 10) === -1000 && numeric(r, 11) === 3000 && numeric(r, 20) === -1000),
  )
  assert.match(value(query(rows, 'A-AREA')[0], 1), /^129\.2 ft\\U\+00B2$/)
})

test('one opening cuts both faces on a partially shared wall, leaving no duplicate span', () => {
  const main = room('living', rect(0, 0, 4, 5))
  const den = room('office', rect(4, 1, 2, 3))
  den.openings.push(opening('door', 3))
  const file = exportDXF(newFloor('Shared', [main, den]))
  const spans = query(records(file), 'A-WALL')
    .filter((r) => numeric(r, 10) === 4000 && numeric(r, 11) === 4000)
    .map((r) => [-numeric(r, 20) || 0, -numeric(r, 21) || 0])
  assert.deepEqual(spans, [
    [0, 1000],
    [1000, 2000],
    [3000, 4000],
    [4000, 5000],
  ])
})

test('diagonal shared walls are deduplicated and cut along their true length', () => {
  const a = room('other', [pt(0, 0), pt(4, 0), pt(0, 3)])
  const b = room('other', [pt(4, 0), pt(4, 3), pt(0, 3)])
  a.openings = [opening('passage', 1, 0.5, 1.2)]
  const rows = records(exportDXF(newFloor('Plan', [a, b])))
  const walls = query(rows, 'A-WALL')
  const sum = walls.reduce(
    (s, r) => s + Math.hypot(numeric(r, 10) - numeric(r, 11), numeric(r, 20) - numeric(r, 21)),
    0,
  )
  assert.ok(Math.abs(sum - 17800) < 1e-5)
  assert.equal(query(rows, 'A-OPEN').length, 2)
})

test('hinge reversal changes the pivot while both swing arcs remain 90°', () => {
  const r = room('other', rect(0, 0, 6, 3))
  r.openings = [
    opening('door', 0, 0.25),
    opening('door', 0, 0.75, 1, true),
    opening('window', 2, 0.5, 2),
  ]
  const rows = records(exportDXF(newFloor('Plan', [r])))
  const arcs = query(rows, 'A-DOOR', 'ARC')
  assert.deepEqual(
    arcs.map((r) => [10, 40, 50, 51].map((c) => numeric(r, c))),
    [
      [1000, 1000, 270, 0],
      [5000, 1000, 180, 270],
    ],
  )
  assert.equal(query(rows, 'A-GLAZ', 'LINE').length, 8)
  assert.equal(query(rows, 'A-WALL').length, 7)
})

test('rotated furniture footprints export as closed polylines', () => {
  const r = room('other', rect(0, 0, 4, 5))
  r.items = [item('desk', 1, 2, 90, 2, 0.8)]
  const [outline] = query(records(exportDXF(newFloor('Plan', [r]))), 'A-FURN', 'LWPOLYLINE')
  assert.equal(numeric(outline, 70), 1)
  assert.deepEqual(values(outline, 10).map(Number), [1400, 1400, 600, 600])
  assert.deepEqual(values(outline, 20).map(Number), [-1000, -3000, -3000, -1000])
})

test('a rotated floor retains four aligned dimensions on the true exterior edges', () => {
  const r = room('office', [pt(0, 0), pt(4, 3), pt(1, 7), pt(-3, 4)])
  const dims = query(records(exportDXF(newFloor('Rotated', [r]))), 'A-DIMS', 'DIMENSION')
  assert.equal(dims.length, 4)
  for (const row of dims) {
    const len = Math.hypot(numeric(row, 13) - numeric(row, 14), numeric(row, 23) - numeric(row, 24))
    assert.equal(len, 5000)
  }
})

test('native aligned dimensions have renderable anonymous blocks and distinct handles', () => {
  const floor = newFloor('Plan', [room('other', rect(0, 0, 6, 6))])
  floor.dimensions = [
    { a: pt(1, 1), b: pt(4, 5) },
    { a: pt(0, 0), b: pt(0, 0) },
  ]
  const rows = records(exportDXF(floor, 'ft'))
  const dimensions = query(rows, 'A-DIMS', 'DIMENSION')
  assert.equal(dimensions.length, 5)
  const last = dimensions.at(-1)
  assert.equal(numeric(last, 70), 33)
  assert.deepEqual(
    [13, 23, 14, 24].map((code) => numeric(last, code)),
    [1000, -1000, 4000, -5000],
  )
  const refs = rows.filter((r) => r.type === 'BLOCK').map((r) => value(r, 2))
  for (const dim of dimensions) assert.ok(refs.includes(value(dim, 2)))
  assert.ok(rows.some((r) => r.section === 'BLOCKS' && r.type === 'TEXT' && value(r, 1) === '16.40 ft'))
  const ids = rows
    .filter((r) => r.type !== 'SECTION')
    .flatMap((r) => [...values(r, 5), ...values(r, 105)])
  assert.equal(ids.length, new Set(ids).size)
})

test('DXF escapes control codes, line breaks and Unicode and leaves site photos out', () => {
  const r = room('other', rect(0, 0, 4, 4), 'Café 屋\r\n0\r\nEOF\\U+000A%%d')
  r.notes = [{ title: 'not for delivery', photo: 'data:image/jpeg;base64,' }]
  const file = exportDXF(newFloor('Main', [r]))
  assert.doesNotMatch(file, /not for delivery|data:image|%%d/)
  assert.equal(records(file).filter((r) => r.type === 'EOF').length, 1)
  assert.match(file, /Caf\\U\+00E9 \\U\+5C4B/)
})

test('IFC has a project, site, building, stacked storeys and one solid per room', () => {
  const p = newProject('Example')
  const first = room('office', rect(0, 0, 3, 4))
  first.height = 3.1
  p.floors[0].rooms = [first, room('office', rect(4, 0, 2, 2))]
  p.floors.push(newFloor('Empty'), newFloor('Level three', [room('other', rect(1, 2, 4, 5))]))
  const file = exportIFC(p)
  assert.match(file, /FILE_SCHEMA\(\('IFC4'\)\)/)
  const count = (type) => file.split('=' + type + '(').length - 1
  for (const type of ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING']) assert.equal(count(type), 1)
  for (const type of ['IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCEXTRUDEDAREASOLID', 'IFCELEMENTQUANTITY'])
    assert.equal(count(type), 3)
  assert.equal(count('IFCRELAGGREGATES'), 5)
  assert.match(file, /IFCBUILDINGSTOREY\(.*'Level three'.*,5\.8\);/)
  assert.match(file, /IFCQUANTITYAREA\('NetFloorArea',\$,\$,12\.,\$\)/)
  assert.match(file, /IFCQUANTITYVOLUME\('NetVolume',\$,\$,37\.2,\$\)/)
  assert.match(file, /IFCSIUNIT\(\*,\.LENGTHUNIT\.,\$,\.METRE\.\)/)
})

test('IFC has stable unique 22-character identifiers, closed profiles and no dangling references', () => {
  const p = sample(),
    file = exportIFC(p)
  const guids = (s) => [...s.matchAll(/^#\d+=IFC\w+\('([0-3][a-zA-Z0-9_$]{21})'/gm)].map((m) => m[1])
  const ids = guids(file)
  assert.ok(ids.length > 20)
  assert.equal(new Set(ids).size, ids.length)
  p.floors[0].rooms[0].name = 'Updated'
  assert.deepEqual(guids(exportIFC(p)), ids)
  const refs = new Set(file.match(/^#\d+(?==)/gm))
  for (const ref of file.match(/#\d+/g)) assert.ok(refs.has(ref))
  for (const line of file.match(/IFCPOLYLINE\(.*\);/g)) {
    const loop = line.match(/#\d+/g)
    assert.equal(loop[0], loop.at(-1))
  }
})

test('IFC keeps an empty storey valid and encodes foreign labels as ASCII STEP strings', () => {
  const p = newProject("Renée's 屋 🏠\\X0\\\nENDSEC;")
  const file = exportIFC(p)
  assert.match(file, /^[\x20-\x7e\r\n]*$/)
  assert.match(file, /Ren\\X2\\00E9\\X0\\e''s/)
  assert.match(file, /\\X4\\0001F3E0\\X0\\/)
  assert.equal(file.match(/^ENDSEC;/gm).length, 2)
  assert.doesNotMatch(file, /IFCRELAGGREGATES\(.*,\(\)\)/)
})
