import assert from 'node:assert/strict'
import test from 'node:test'
import { rect } from '../src/geometry.js'
import {
  DEFAULT_TOLERANCE,
  MAX_CHECK_CSV_SIZE,
  checkMeasurements,
  measurementContext,
  measurementCSV,
  readFieldLength,
  readMeasurementCSV,
} from '../src/measurementCheck.js'

const project = { id: 'project' }
const floor = { id: 'floor' }
const room = { id: 'room', points: rect(0, 0, 4, 3) }
const context = measurementContext(project, floor, room)

test('numbering follows the stored outline, including the closing edge', () => {
  assert.deepEqual(
    context.walls.map(({ number, plan }) => [number, plan]),
    [
      [1, 4],
      [2, 3],
      [3, 4],
      [4, 3],
    ],
  )
  assert.deepEqual(context.walls[3].b, room.points[0])
  assert.equal(measurementContext(project, floor, null), null)
  assert.equal(measurementContext(project, floor, { ...room, points: rect(0, 0, 0, 3) }), null)
  const concave = {
    ...room,
    points: [
      [0, 0],
      [4, 0],
      [4, 2],
      [1, 2],
      [1, 3],
      [0, 3],
    ].map(([x, y]) => ({ x, y })),
  }
  assert.deepEqual(
    measurementContext(project, floor, concave).walls.map(({ plan }) => plan),
    [4, 2, 3, 1, 1, 3],
  )
})

test('field inputs accept decimal units and reject missing, nonpositive and invalid values', () => {
  assert.equal(readFieldLength('12.5', 0.0254), 0.3175)
  assert.equal(readFieldLength(' 25,4 ', 0.001), 0.0254)
  assert.equal(readFieldLength('1e-3', 1), 0.001)
  assert.equal(readFieldLength('.5', 1), 0.5)
  for (const input of ['', ' ', '0', '-1', 'Infinity', '999999999', '0x11', '1,2.3', '4m', '1 1/2'])
    assert.equal(readFieldLength(input, 1), null, input)
})

test('statistics and tolerance use absolute error from measured walls only', () => {
  const { results, measured, within, mean, max } = checkMeasurements(
    context.walls,
    [4.025, null, 3.95, 3],
    0.025,
  )
  assert.deepEqual(
    results.map(({ status }) => status),
    ['within', 'pending', 'above', 'within'],
  )
  assert.equal(measured, 3)
  assert.equal(within, 2)
  assert.ok(Math.abs(mean - 0.025) < 1e-12)
  assert.ok(Math.abs(max - 0.05) < 1e-12)
  assert.equal(checkMeasurements(context.walls, [], DEFAULT_TOLERANCE).mean, null)
  assert.equal(checkMeasurements(context.walls, [4], null).results[0].status, 'unrated')
})

test('CSV round-trips partial readings and tolerance locally, accepting CRLF and LF', () => {
  const readings = [3.998, null, 4, null]
  const tolerance = 0.01905
  const csv = measurementCSV(context, readings, tolerance)
  assert.match(csv, /1,4,3\.998,.*?,within/)
  assert.match(csv, /2,3,,,pending/)
  assert.deepEqual(readMeasurementCSV(context, csv), { readings, tolerance })
  assert.deepEqual(readMeasurementCSV(context, '\uFEFF' + csv.replaceAll('\r\n', '\n')), {
    readings,
    tolerance,
  })
})

test('CSV rejects different identities and any changed outline, including reordered equal-length walls', () => {
  const csv = measurementCSV(context, [4, null, null, null], DEFAULT_TOLERANCE)
  for (const candidate of [
    measurementContext({ id: 'different' }, floor, room),
    measurementContext(project, { id: 'different' }, room),
    measurementContext(project, floor, { ...room, id: 'rescan' }),
    measurementContext(project, floor, { ...room, points: rect(0, 0, 4.000001, 3) }),
    measurementContext(project, floor, { ...room, points: rect(5, 5, 4, 3) }),
    measurementContext(project, floor, {
      ...room,
      points: [...room.points.slice(2), ...room.points.slice(0, 2)],
    }),
  ]) {
    assert.throws(() => readMeasurementCSV(candidate, csv), /another room or an earlier outline/)
  }
  const renamed = measurementContext(project, floor, { ...room, name: 'Recently renamed' })
  assert.equal(readMeasurementCSV(renamed, csv).readings[0], 4)
})

test('CSV rejects malformed or tampered reference lengths and recalculates derived errors', () => {
  const csv = measurementCSV(context, [4, null, null, null], DEFAULT_TOLERANCE)
  assert.throws(() => readMeasurementCSV(context, 'wall,distance\n1,4'), /Choose a Sitefold/)
  assert.throws(() => readMeasurementCSV(context, 'x'.repeat(MAX_CHECK_CSV_SIZE + 1)), /too large/)
  for (const input of [
    csv.replace('2,3,,,pending', '1,3,,,pending'),
    csv.replace('2,3,,,pending', '2,5,,,pending'),
    csv.replace('2,3,,,pending', '2,3,-7,,pending'),
    csv.replace('2,3,,,pending\r\n', ''),
    csv.replace('1,4,4,0,within', '1,4,4'),
    csv.replace(',0.025\r\n', ',0\r\n'),
  ]) {
    assert.throws(() => readMeasurementCSV(context, input), /invalid wall length or tolerance/)
  }
  const { readings, tolerance } = readMeasurementCSV(
    context,
    csv.replace('1,4,4,0,within', '1,4,4.2,0,within'),
  )
  assert.equal(checkMeasurements(context.walls, readings, tolerance).results[0].status, 'above')
})
