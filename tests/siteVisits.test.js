import test from 'node:test'
import assert from 'node:assert/strict'
import { newProject, newFloor, room, sample } from '../src/model.js'
import { rect, move, uid } from '../src/geometry.js'
import { readProject } from '../src/model.js'
import { transformFloor } from '../src/stairAlignment.js'
import {
  checkpoint,
  coverage,
  crewStart,
  crewChanges,
  reviewChanges,
  applyChanges,
  compareVisit,
} from '../src/siteVisits.js'

const project = () => {
  const p = newProject('Site')
  p.floors = [newFloor('Level', [room('office', rect(0, 0, 4, 3)), room('kitchen', rect(4, 0, 3, 3))])]
  return p
}

test('repeated surveys survive a backup without retaining field photos or recursive history', () => {
  const p = sample(),
    f = p.floors[0]
  f.rooms[0].notes.push({
    id: uid(),
    title: 'Private',
    text: 'key',
    photo: 'data:image/png;base64,AAAA',
    x: 2,
    y: 2,
    status: 'Open',
  })
  const before = checkpoint(f, 'Survey')
  f.surveys = [before, checkpoint(f, 'Target')]
  f.rooms[0].height += 1
  const after = readProject(JSON.parse(JSON.stringify(p))).floors[0]
  assert.equal(after.surveys.length, 2)
  assert.equal(after.surveys[0].rooms[0].height, f.rooms[0].height - 1)
  assert.equal(JSON.stringify(after.surveys).includes('Private'), false)
  assert.equal(after.surveys[1].surveys, undefined)
  assert.equal(compareVisit(before, after, 0.02).changes.rooms[0].changes[0], 'height')
  for (const invalid of [[before, before], [{ ...before, created: NaN }], Array(25).fill(before)]) {
    f.surveys = invalid
    assert.throws(() => readProject(p))
  }
})

test('wall progress counts shared and partial runs once and tolerates bounded offsets', () => {
  const f = project().floors[0]
  const placed = { ...f, rooms: [f.rooms[0]] }
  const m = coverage(f, placed, 0)
  assert.equal(m.target, 23)
  assert.equal(m.present, 14)
  assert.equal(m.missing, 9)
  assert.equal(coverage(f, f, 0).present, 23)
  const moved = { ...f, rooms: placed.rooms.map((r) => move(r, 0, 0.03)) }
  assert.ok(coverage(f, moved, 0.04).present > 13.9)
  assert.ok(coverage(f, moved, 0.01).present < 7)
  assert.equal(coverage(placed, f, 0).extra, 9)
  assert.equal(coverage({ rooms: [] }, f, 0.05).fraction, null)
  assert.throws(() => coverage(f, f, -1))
})

test('a joint survey merges non-conflicting edits once, and requires a decision for each collision', () => {
  const p = project(),
    f = p.floors[0]
  f.rooms[0].notes = [
    { id: uid(), title: 'Private', x: 1, y: 1, status: 'Open', text: 'do not send', photo: '' },
  ]
  const start = checkpoint(f, 'Kickoff')
  f.surveys = [start]
  const invite = crewStart(f, start)
  const copy = readProject(JSON.parse(JSON.stringify(invite.project))).floors[0]
  assert.equal(copy.id, f.id)
  assert.equal(JSON.stringify(invite).includes('Private'), false)
  copy.rooms[0].name = 'Study'
  copy.rooms[1].height = 3.1
  const patch = crewChanges(copy, copy.surveys[0], 'East team')
  const local = structuredClone(f)
  local.rooms[1].height = 2.9
  const review = reviewChanges(local, patch)
  assert.equal(review.conflicts.length, 1)
  assert.throws(() => applyChanges(local, review, {}), /Choose/)
  const accepted = applyChanges(local, review, { [local.rooms[1].id]: 'local' })
  assert.equal(accepted.rooms[1].height, 2.9)
  assert.equal(accepted.rooms[0].name, 'Study')
  assert.equal(accepted.rooms[0].notes[0].title, 'Private')
  assert.equal(local.rooms[0].name, 'Office')
  assert.throws(() => reviewChanges(accepted, patch), /already/)
  assert.throws(() => reviewChanges(f, { ...patch, floorId: uid() }), /floor/)
  const stale = structuredClone(f)
  stale.surveys[0].rooms[0].height = 4
  assert.throws(() => reviewChanges(stale, patch), /base|match/)
  const broken = structuredClone(patch)
  broken.rooms[0].points = []
  assert.throws(() => reviewChanges(f, broken))
})

test('cross-team edits cannot erase local notes or create overlap', () => {
  const p = project(),
    f = p.floors[0],
    base = checkpoint(f, 'Start')
  f.surveys = [base]
  const guest = structuredClone(f)
  guest.rooms.shift()
  f.rooms[0].notes = [{ id: uid(), x: 1, y: 1, status: 'Open', title: 'Private', text: '', photo: '' }]
  const deleted = reviewChanges(f, crewChanges(guest, base, 'Field'))
  assert.throws(() => applyChanges(f, deleted, {}), /notes/)
  guest.rooms.push(room('hall', rect(0, 4, 4, 2)))
  f.rooms.push(room('office', rect(0, 4, 4, 2)))
  f.rooms[0].notes = []
  const collision = reviewChanges(f, crewChanges(guest, base, 'Field'))
  assert.throws(() => applyChanges(f, collision, {}), /overlap|outline/)
})

test('a guest edit cannot strand a private note outside the room', () => {
  const f = project().floors[0],
    base = checkpoint(f, 'Survey')
  f.surveys = [base]
  const team = structuredClone(f)
  team.rooms[0].points = rect(0, 0, 3.5, 3)
  f.rooms[0].notes = [
    { id: uid(), x: 3.75, y: 1, title: 'Private', text: '', status: 'Open', photo: '' },
  ]
  const diff = reviewChanges(f, crewChanges(team, base, 'Field'))
  assert.throws(() => applyChanges(f, diff, {}), /note outside/)
  assert.equal(f.rooms[0].points[1].x, 4)
})

test('moving an existing room through team exchange retains the original scale evidence', () => {
  const f = project().floors[0],
    base = checkpoint(f, 'Survey')
  f.surveys = [base]
  f.rooms[0].camera = {
    method: 'photos',
    scaled: true,
    referenceWall: 0,
    referenceLength: 4,
    heightMeasured: false,
    residual: 0.012,
    guided: false,
  }
  const guest = readProject(crewStart(f, base).project).floors[0]
  guest.rooms[0] = move(guest.rooms[0], -0.25, 0)
  const changes = crewChanges(guest, base, 'Field')
  const result = applyChanges(f, reviewChanges(f, changes), {})
  assert.deepEqual(result.rooms[0].camera, f.rooms[0].camera)
  const forged = structuredClone(changes)
  forged.rooms[0].camera = f.rooms[0].camera
  assert.throws(() => reviewChanges(f, forged), /Only layout/)
})

test('a returned survey follows whole-floor alignment while a changed base cannot pass as a rotation', () => {
  const f = sample().floors[0],
    base = checkpoint(f, 'Survey')
  f.surveys = [base]
  const team = structuredClone(f)
  team.rooms[0].height = 3.55
  const change = crewChanges(team, base, 'West')
  const local = transformFloor(f, { turn: 29, dx: 4, dy: -2 })
  assert.equal(coverage(local.surveys[0], local, 0).fraction, 1)
  const review = reviewChanges(local, change)
  assert.equal(review.realigned, true)
  assert.equal(review.changes.length, 1)
  const result = applyChanges(local, review, {})
  assert.equal(result.rooms[0].height, 3.55)
  assert.ok(Math.abs(result.rooms[0].points[0].x - local.rooms[0].points[0].x) < 1e-8)
  const stale = structuredClone(change)
  stale.base[1].height = 3.3
  assert.throws(() => reviewChanges(local, stale), /base/)
})
