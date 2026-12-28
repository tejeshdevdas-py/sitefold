import assert from 'node:assert/strict'
import test from 'node:test'
import { askProject } from '../src/assistantQuery.js'
import { breakdown, newLine, templates } from '../src/costing.js'
import { pt, rect, uid } from '../src/geometry.js'
import { newFloor, newProject, readProject, room } from '../src/model.js'
import { snapshot } from '../src/renovation.js'
import { checkpoint } from '../src/siteVisits.js'

function fixture() {
  const project = newProject('Grove House')
  const kitchen = room('kitchen', rect(0, 0, 4, 3), 'Kitchen')
  const studio = room('office', rect(4, 0, 3, 3), 'Studio')
  const upperKitchen = room('kitchen', rect(0, 0, 5, 4), 'Kitchen')
  const loft = room('bedroom', rect(5, 0, 6, 4), 'Loft')
  const [floor] = project.floors
  floor.rooms.push(kitchen, studio)
  kitchen.openings.push({ id: uid(), type: 'door', edge: 1, t: 0.5, width: 0.9, flip: false })
  kitchen.notes.push({
    id: uid(),
    x: 2,
    y: 1,
    title: 'Loose tile',
    text: 'Replace cracked blue tile beside the sink.',
    photo: '',
    status: 'Open',
  })
  loft.notes.push({
    id: uid(),
    x: 8,
    y: 2,
    title: 'Ceiling',
    text: 'Ceiling touch-up completed.',
    photo: '',
    status: 'Resolved',
  })
  floor.dimensions.push({ id: uid(), a: pt(0, 0), b: pt(4, 0) })
  floor.baseline = snapshot(floor, 'Original layout')
  floor.baseline.rooms[0].points = rect(0, 0, 3, 3)
  floor.surveys = [checkpoint(floor, 'Framing visit')]
  const upper = newFloor('Upper floor', [upperKitchen, loft])
  project.floors.push(upper)
  project.estimate.items = [
    { ...newLine(templates[1]), rate: 6, waste: 0 },
    { ...newLine(templates[0]), scope: 'room:' + kitchen.id, rate: 40, waste: 10 },
  ]
  project.estimate.taxRate = 10
  const ask = (question, options) => askProject({ question, project, floor, room: kitchen, ...options })
  return { ask, project, floor, kitchen, upperKitchen, studio, upper, loft }
}

test('calculates real room and floor quantities, measurements and shared openings', () => {
  const { ask } = fixture()
  assert.equal(ask('What is the total floor area?').answer.quantity.value, 65)
  assert.equal(ask('What is the Ground floor area?').answer.quantity.value, 21)
  assert.equal(ask('How many doors are in Studio?').answer.quantity.value, 1)
  assert.equal(ask('How many doors in Ground floor Kitchen and Studio?').answer.quantity.value, 1)
  assert.equal(ask('How wide is the door in Studio?').answer.rows[0].value, '0.90 m')
  assert.equal(
    ask('How much paintable wall area is in Studio?').answer.quantity.value,
    12 * 2.7 - 0.9 * 2.1,
  )
  assert.equal(ask('What are the dimensions of the Studio?').answer.rows[0].value, '3.00 m × 3.00 m')
  assert.equal(ask('How long is wall 2 in Studio?').answer.quantity.value, 3)
  assert.equal(ask('Show drawn dimensions on Ground floor').answer.rows[0].value, '4.00 m')
  assert.equal(ask('How many kitchens are upstairs?').answer.quantity.value, 1)
})

test('keeps follow-ups grounded in prior scope, current data and requested units', () => {
  const { ask, studio } = fixture()
  const first = ask('What is the floor area of Studio?')
  const second = ask('In square feet?', { memory: first.state })
  assert.match(second.answer.title, /96\.9 ft²/)
  assert.match(second.answer.text, /Studio/)
  assert.match(ask('With 10% waste', { memory: second.state }).answer.title, /106\.6 ft² including 10%/)
  assert.match(ask('What if I pay 25 per m²?', { memory: first.state }).answer.title, /225\.00/)
  assert.match(
    ask('How many boxes at 1.2 m² per box?', { memory: first.state }).answer.title,
    /8 boxes/,
  )
  assert.match(ask('How many boxes at 0.3 m per box?', { memory: first.state }).answer.title, /unit/)
  assert.match(
    ask('What if I pay EUR 25 per m²?', { memory: first.state }).answer.title,
    /project currency/,
  )
  studio.points = rect(4, 0, 2, 3)
  assert.match(ask('In square metres?', { memory: first.state }).answer.title, /6\.0 m²/)
})

test('compares selected places, ranks rooms and floors, and disambiguates room names', () => {
  const { ask, upperKitchen, loft, studio } = fixture()
  const initial = ask('How big is the Kitchen?')
  assert.equal(initial.answer.choices.length, 2)
  assert.equal(ask('Upper floor', { memory: initial.state }).answer.quantity.value, 20)
  assert.equal(
    ask('Kitchen · Upper floor', { memory: initial.state, selection: upperKitchen.id }).answer.quantity
      .value,
    20,
  )
  const comparison = ask('Compare Loft and Studio')
  assert.match(comparison.answer.text, /15\.0 m² more/)
  assert.match(ask('How much larger in percent?', { memory: comparison.state }).answer.text, /166\.67%/)
  assert.equal(ask('And Studio?', { memory: comparison.state }).answer.quantity.value, 9)
  assert.equal(ask('Which room is largest?').answer.sources[0].id, loft.id)
  assert.equal(ask('Which floor is largest?').answer.quantity.value, 44)
  assert.equal(
    ask('What is the area of the Studio?', {
      model: { status: 'ready', intent: 'measure', metric: 'area', ids: [loft.id] },
    }).answer.sources[0].id,
    studio.id,
  )
  assert.equal(ask('How big is the Penthouse?').answer.title, 'Which room or floor?')
})

test('reads actual estimate lines, notes and renovation snapshots', () => {
  const { ask, project, kitchen } = fixture()
  const estimate = ask('What is the estimate total?').answer
  assert.equal(estimate.quantity.value, breakdown(project).total)
  const scoped = ask('What is the estimate for Ground floor Kitchen?').answer
  assert.equal(scoped.quantity.value, 528)
  assert.match(scoped.detail, /Broader estimate lines/)
  const notes = ask('Show open field notes').answer
  assert.equal(notes.rows.length, 1)
  assert.equal(notes.sources[0].id, kitchen.id)
  assert.match(notes.rows[0].note, /Replace cracked blue tile/)
  assert.equal(ask('Show notes about completed').answer.rows[0].label, 'Ceiling')
  assert.match(ask('What changed since the original layout?').answer.rows[1].note, /9\.0 m² → 12\.0 m²/)
  assert.equal(ask('What changed since Framing visit?').answer.rows[0].value, '0 changed rooms')
  assert.equal(ask('What changed since an unknown visit?').answer.title, 'No matching saved layout')
  assert.match(ask('Compare renovation costs').answer.title, /Estimate change/)
})

test('previews supported edits without mutating the project and rejects unknown commands', () => {
  const { ask, project, floor, kitchen, studio } = fixture()
  const before = structuredClone(project)
  const height = ask('Set Studio ceiling height to 9 ft').answer.preview
  assert.equal(height.floor.id, floor.id)
  assert.equal(height.floor.rooms.find((entry) => entry.id === studio.id).height, 2.7432000000000003)
  assert.doesNotThrow(() => readProject({ ...project, floors: [height.floor, project.floors[1]] }))
  const note = ask('Add a note to Ground floor Kitchen: <b>verify</b> the window width').answer.preview
  assert.equal(
    note.floor.rooms.find((entry) => entry.id === kitchen.id).notes.at(-1).text,
    '<b>verify</b> the window width',
  )
  const line = ask('Add a flooring estimate line for Studio at USD 32 per ft² with 5% waste').answer
    .preview
  assert.equal(line.line.scope, 'room:' + studio.id)
  assert.equal(line.line.unit, 'ft²')
  assert.equal(line.line.waste, 5)
  assert.deepEqual(project, before)
  for (const question of [
    'Set Penthouse ceiling height to 2.8 m',
    'Do not remove the furniture',
    'Remove furniture and delete the floor',
    'Remove sofa from furniture',
    'Set ceiling height to 9 kg',
    'Add a note for Penthouse: This belongs elsewhere',
    'Add a flooring estimate line for Studio at EUR 32 per ft²',
  ])
    assert.equal(ask(question).answer.preview, undefined, question)
})

test('accepts only grounded, read-only inferred intentions', () => {
  const { ask, project, studio } = fixture()
  const before = structuredClone(project)
  const question = 'How spacious are the working quarters?'
  const model = { status: 'ready', intent: 'measure', metric: 'area', ids: [studio.id] }
  assert.equal(ask(question, { model }).suggestModel, undefined)
  assert.equal(ask(question, { model }).answer.quantity.value, 9)
  for (const invalid of [
    { ...model, intent: 'edit' },
    { ...model, metric: 'invent' },
    { ...model, ids: ['absent'] },
  ]) {
    const result = ask(question, { model: invalid })
    assert.equal(result.answer.quantity, undefined)
    assert.equal(result.answer.preview, undefined)
  }
  assert.deepEqual(project, before)
})

test('offers project queries on an empty plan and requires a real room for an edit', () => {
  const project = newProject('Unmeasured house')
  const [floor] = project.floors
  const ask = (question) => askProject({ question, project, floor }).answer
  assert.equal(ask('What is the total floor area?').title, 'No measured rooms')
  assert.equal(ask('How many rooms?').quantity.value, 0)
  assert.equal(ask('Set ceiling height to 2.8 m').preview, undefined)
  assert.equal(ask('What is the estimate total?').title, 'No estimate lines yet')
})
