import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bimExample } from '../scripts/bim-check.mjs'
import { exportIFC } from '../src/cadIfc.js'
import { buildingDrawing, drawingSVG } from '../src/bimDrawings.js'
import { physicalBuilding, wallProfile } from '../src/bimModel.js'
import { room, newFloor } from '../src/model.js'
import { pt, rect } from '../src/geometry.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, a + ' expected near ' + b)
const hit = (r, x, z) => r.x0 < x && x < r.x1 && r.z0 < z && z < r.z1

test('minimal older IFC callers can still export bare room outlines', () => {
  const floors = [{ name: 'Ground floor', rooms: [{ points: rect(0, 0, 2, 3), height: 2.7 }] }]
  const file = exportIFC({ name: 'Legacy outline', floors })
  assert.match(file, /IFCSPACE\(/)
  assert.equal((file.match(/IFCWALL\(/g) || []).length, 4)
  assert.match(file, /IFCSLAB\(/)
  assert.match(file, /Sitefold_Assumptions/)
  assert.match(file, /Assumed thickness 0\.120 m/)
  assert.match(file, /Assumed thickness 0\.135 m/)
  floors[0].rooms[0].camera = { scaled: true }
  assert.match(
    exportIFC({ floors }),
    /Experimental camera dimensions\. Verify on site\. Original scale from reference wall/,
  )
})

test('shared walls survive T junctions, opposing observations and changed room order', () => {
  const project = bimExample()
  const floor = project.floors[0]
  const [studio, kitchen] = floor.rooms
  studio.openings[1].t = 0.5
  kitchen.openings.push({ id: 'repeated', type: 'door', edge: 3, t: 0, width: 0.9 })
  const walls = physicalBuilding(project.floors).levels[0].walls
  assert.equal(walls.length, 6)
  const shared = walls.find((w) => w.openings.some((o) => o.key === 'shared-door'))
  assert.equal(shared.openings.length, 1)
  near(shared.openings[0].end - shared.openings[0].start, 0.9)
  const branch = walls.find((w) => w.line.at(w.start).y === 3 && w.line.at(w.end).y === 3)
  // Only the branch against the unperforated wall can be trimmed here.
  near(wallProfile(branch)[0].x, 4)
  near(wallProfile(branch)[1].x, 6.94)
  floor.rooms.reverse()
  assert.deepEqual(
    physicalBuilding(project.floors).levels[0].walls.map((w) => w.key),
    walls.map((w) => w.key),
  )
})

test('elevations preserve visible widths, default sill heights and setbacks', () => {
  const p = bimExample()
  const drawing = buildingDrawing(physicalBuilding(p.floors), { side: 'North' })
  const windows = drawing.shapes.filter((r) => r.type === 'window')
  assert.equal(windows.length, 1)
  near(windows[0].x0, -2.7)
  near(windows[0].x1, -1.3)
  near(windows[0].z0, 0.84)
  near(windows[0].z1, 2.04)
  assert.ok(drawing.shapes.some((r) => r.type === 'wall' && hit(r, -4.5, 5)))
  assert.ok(!drawing.shapes.some((r) => hit(r, -6.1, 5)))
  assert.ok(!drawing.shapes.some((r) => r.type === 'door' && hit(r, -4, 1)))
})

test('near facades hide rear windows within their overlap and leave exposed portions visible', () => {
  const front = room('office', rect(0, 0, 3, 2), 'Forecourt')
  const rear = room('office', [pt(0, 4), pt(5, 5), pt(5, 7), pt(0, 6)], 'Setback')
  rear.openings = [{ id: 'rear-window', type: 'window', edge: 0, t: 0.55, width: 2 }]
  const drawing = buildingDrawing(physicalBuilding([newFloor('Ground', [front, rear])]), {
    side: 'North',
  })
  const windows = drawing.shapes.filter((r) => r.type === 'window')
  assert.ok(windows.some((r) => hit(r, -3.4, 1.4)))
  assert.ok(!windows.some((r) => hit(r, -2.6, 1.4)))
})

test('sections locate the shaft, true slab edges, apertures and storey rise', () => {
  const p = bimExample()
  const model = physicalBuilding(p.floors)
  assert.equal(model.levels[1].elevation, 3.25)
  const section = buildingDrawing(model, { axis: 'EW', coordinate: 1.62 })
  near(section.top, 5.95)
  assert.ok(section.shapes.some((r) => r.type === 'door' && hit(r, 4, 1.2)))
  assert.ok(!section.shapes.some((r) => r.type === 'wall' && hit(r, 4, 1.2)))
  assert.ok(section.shapes.some((r) => r.type === 'wall' && hit(r, 4, 2.4)))
  const shaft = buildingDrawing(model, { axis: 'EW', coordinate: 3.8 })
  const across = shaft.shapes.filter((r) => r.type === 'stair')
  assert.equal(across.length, 1)
  near(across[0].x0, 1.2 - 0.44)
  near(across[0].x1, 1.2 + 0.44)
  const along = buildingDrawing(model, { axis: 'NS', coordinate: 1.2 })
  const flight = along.shapes.filter((r) => r.type === 'stair')
  assert.equal(flight.length, 19)
  near(Math.min(...flight.map((t) => t.x0)), -5.19)
  near(Math.max(...flight.map((t) => t.x1)), -2.41)
  near(Math.max(...flight.map((t) => t.z1)), 3.25)
  assert.ok(shaft.shapes.some((r) => r.type === 'stair' && hit(r, 1.2, 0.7)))
  assert.ok(!shaft.shapes.some((r) => r.type === 'slab' && hit(r, 1.2, 3.2)))
  assert.ok(shaft.shapes.some((r) => r.type === 'slab' && hit(r, 1.8, 3.2)))
  assert.equal(buildingDrawing(model, { axis: 'EW', coordinate: 7 }).shapes.length, 0)
})

test('exported SVG embeds legible level labels, a scaled ruler and escaped project text', () => {
  const model = physicalBuilding(bimExample().floors)
  const drawing = buildingDrawing(model, { side: 'South' })
  const svg = drawingSVG(drawing, {
    project: 'Studio & Lab <2>\u0001\ud800',
    title: 'South elevation',
    caption: 'By plan',
    units: 'ft',
  })
  assert.match(svg, /<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/)
  assert.match(svg, /Studio &amp; Lab &lt;2&gt;/)
  assert.match(svg, /First floor/)
  assert.match(svg, /\+10\.66 ft/)
  assert.doesNotThrow(() => encodeURIComponent(svg))
  assert.doesNotMatch(svg, /NaN|Infinity|<image|<script/)
})
