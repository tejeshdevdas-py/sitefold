import { dist, edges, validPoly } from './geometry.js'

export const DEFAULT_TOLERANCE = 0.025
export const MAX_CHECK_CSV_SIZE = 128 * 1024
const FILE_TAG = 'sitefold_measurement_check_v1'
const COLUMNS = 'wall,plan_m,field_m,absolute_error_m,result'

export function measurementContext(project, floor, room) {
  const ids = [project?.id, floor?.id, room?.id]
  if (ids.some((id) => typeof id !== 'string' || !id) || !validPoly(room?.points)) return null

  // Wall numbers follow the stored point order. Include all endpoints so a translated,
  // rotated or reordered room cannot accidentally reuse the same wall numbers.
  const identity = encodeURIComponent(JSON.stringify([...ids, room.points.map(({ x, y }) => [x, y])]))
  const walls = edges(room.points).map(([a, b], index) => ({
    a,
    b,
    number: index + 1,
    plan: dist(a, b),
  }))
  if (walls.some(({ plan }) => !positiveLength(plan))) return null
  return { identity, walls }
}

function positiveLength(value) {
  return Number.isFinite(value) && value > 0 && value <= 100000
}

export function readFieldLength(text, metresPerUnit) {
  const decimal = text.trim().replace(',', '.')
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal)) return null
  const metres = Number(decimal) * metresPerUnit
  return positiveLength(metres) ? metres : null
}

export function checkMeasurements(walls, readings, tolerance) {
  let measured = 0
  let within = 0
  let mean = 0
  let max = 0
  const results = walls.map((wall, index) => {
    const field = readings[index]
    if (!positiveLength(field)) return { ...wall, field: null, error: null, status: 'pending' }
    const error = Math.abs(field - wall.plan)
    const roundoff = Number.EPSILON * Math.max(field, wall.plan, tolerance)
    const status = positiveLength(tolerance)
      ? error <= tolerance + roundoff
        ? 'within'
        : 'above'
      : 'unrated'
    measured += 1
    if (status === 'within') within += 1
    mean += (error - mean) / measured
    max = Math.max(max, error)
    return { ...wall, field, error, status }
  })
  return { results, measured, within, mean: measured ? mean : null, max: measured ? max : null }
}

export function measurementCSV(context, readings, tolerance) {
  const { results } = checkMeasurements(context.walls, readings, tolerance)
  const rows = results.map(({ number, plan, field, error, status }) =>
    [number, plan, field, error, status].join(','),
  )
  return [[FILE_TAG, context.identity, tolerance].join(','), COLUMNS, ...rows, ''].join('\r\n')
}

function csvLength(value) {
  if (!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return null
  const number = Number(value)
  return positiveLength(number) ? number : null
}

export function readMeasurementCSV(context, content) {
  const invalid = 'This CSV is incomplete or contains an invalid wall length or tolerance.'
  if (content.length > MAX_CHECK_CSV_SIZE) throw new Error('This measurement CSV is too large.')
  const lines = content.trim().split(/\r?\n/)
  const [tag, identity, rawTolerance, ...extra] = lines[0].split(',')
  if (tag !== FILE_TAG || lines[1] !== COLUMNS)
    throw new Error('Choose a Sitefold measurement check CSV.')
  if (identity !== context.identity)
    throw new Error('This CSV belongs to another room or an earlier outline.')
  const tolerance = csvLength(rawTolerance)
  if (!tolerance || extra.length || lines.length !== context.walls.length + 2) throw new Error(invalid)

  const readings = Array(context.walls.length).fill(null)
  const seen = new Set()
  for (const line of lines.slice(2)) {
    const cells = line.split(',')
    if (cells.length !== 5) throw new Error(invalid)
    const [rawWall, plan, field] = cells
    const index = Number(rawWall) - 1
    const wall = context.walls[index]
    if (!wall || rawWall !== String(wall.number) || seen.has(index)) throw new Error(invalid)
    if (csvLength(plan) !== wall.plan) throw new Error(invalid)
    const reading = field === '' ? null : csvLength(field)
    if (field !== '' && reading === null) throw new Error(invalid)
    readings[index] = reading
    seen.add(index)
  }
  return { readings, tolerance }
}
