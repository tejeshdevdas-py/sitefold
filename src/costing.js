import { area, commonLength, edges, openingLine, perimeter, uid, wallArea } from './geometry.js'
import { finishes, roomFinish } from './finishes.js'

// A doorway drawn in either adjoining room interrupts the baseboard on both sides.
function sharedOpenings(room, floor, include) {
  const walls = edges(room.points)
  let count = 0,
    length = 0
  for (const owner of floor.rooms) {
    for (const opening of owner.openings) {
      if (!include(opening)) continue
      const line = openingLine(owner, opening)
      const overlap = walls.reduce((sum, wall) => sum + commonLength(wall, line), 0)
      if (overlap > 1e-7) {
        count++
        length += overlap
      }
    }
  }
  return { count, length }
}

export const currencies = [
  'USD',
  'EUR',
  'GBP',
  'CAD',
  'AUD',
  'NZD',
  'INR',
  'AED',
  'ZAR',
  'CHF',
  'SGD',
  'BRL',
  'MXN',
  'PHP',
  'SEK',
  'NOK',
  'DKK',
]
export const rules = {
  floor: { name: 'Floor area', units: ['m²', 'ft²'], measure: (room) => area(room.points) },
  walls: { name: 'Wall area less openings', units: ['m²', 'ft²'], measure: wallArea },
  ceiling: { name: 'Ceiling area', units: ['m²', 'ft²'], measure: (room) => area(room.points) },
  perimeter: { name: 'Full perimeter', units: ['m', 'ft'], measure: (room) => perimeter(room.points) },
  trim: {
    name: 'Perimeter less doorways',
    units: ['m', 'ft'],
    measure: (room, floor) =>
      perimeter(room.points) - sharedOpenings(room, floor, (o) => o.type !== 'window').length,
  },
  doors: { name: 'Door count', units: ['each'], opening: 'door' },
  windows: { name: 'Window count', units: ['each'], opening: 'window' },
  volume: {
    name: 'Room volume',
    units: ['m³', 'ft³'],
    measure: (room) => area(room.points) * room.height,
  },
  manual: {
    name: 'Manual quantity',
    units: ['each', 'hour', 'day', 'job', 'box', 'm²', 'ft²', 'm', 'ft', 'm³', 'ft³'],
  },
}

export const templates = [
  { title: 'Flooring', rule: 'floor', waste: 10 },
  { title: 'Wall painting', rule: 'walls', waste: 5 },
  { title: 'Ceiling painting', rule: 'ceiling', waste: 5 },
  { title: 'Baseboards', rule: 'trim', waste: 5 },
  { title: 'Labor', rule: 'manual', unit: 'hour', taxable: false },
  { title: 'Custom item', rule: 'manual' },
]

export function newLine(template, units = 'm') {
  const { rule } = template
  const choices = rules[rule].units
  const unit =
    template.unit ?? choices[units === 'ft' && rule !== 'manual' && choices.length > 1 ? 1 : 0]
  return {
    id: uid(),
    scope: 'all',
    rule,
    unit,
    title: template.title,
    quantity: 1,
    coverage: 0,
    rate: 0,
    waste: template.waste ?? 0,
    taxable: template.taxable ?? true,
  }
}

export function blankEstimate() {
  const today = new Date()
  today.setMinutes(today.getMinutes() - today.getTimezoneOffset())
  return {
    reference: 'EST-001',
    issued: today.toISOString().slice(0, 10),
    issuer: '',
    notes: '',
    currency: 'USD',
    taxRate: 0,
    items: [],
  }
}

export function sampleEstimate(floors) {
  const rooms = floors.flatMap((f) => f.rooms)
  const main = rooms.find((r) => /living/i.test(r.name)) ?? rooms[0]
  return {
    ...blankEstimate(),
    taxRate: 7.5,
    notes:
      'Sample rates for planning only. Confirm site measurements and pricing before ordering materials.',
    items: [
      {
        ...newLine(templates[0]),
        title: 'Oak flooring',
        rate: 48,
        scope: main ? 'room:' + main.id : 'all',
      },
      { ...newLine(templates[1]), title: 'Interior wall paint', rate: 4.25 },
      { ...newLine(templates[2]), title: 'Ceiling paint', rate: 3.5 },
      { ...newLine(templates[3]), title: 'Primed baseboards', rate: 6.8 },
      { ...newLine(templates[4]), title: 'Installation labor', rate: 55, quantity: 24 },
    ],
  }
}

const text = (value, limit, fallback = '') =>
  typeof value === 'string' ? value.slice(0, limit) : fallback
const bounded = (value, max) => (Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0)
const rounded = (n, factor) => Math.round((n + Number.EPSILON * n) * factor) / factor

// Keep imported line IDs unique for edits and preserve broken references for review.
export function validateEstimate(input) {
  const clean = blankEstimate()
  if (!input || typeof input !== 'object') return clean
  if (currencies.includes(input.currency)) clean.currency = input.currency
  clean.reference = text(input.reference, 48, clean.reference)
  clean.issuer = text(input.issuer, 120)
  clean.notes = text(input.notes, 2000)
  const issued = input.issued
  if (
    typeof issued === 'string' &&
    /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(issued) &&
    Number.isFinite(Date.parse(issued)) &&
    new Date(issued).toISOString().startsWith(issued)
  )
    clean.issued = issued
  clean.taxRate = rounded(bounded(input.taxRate, 100), 1000)
  const ids = new Set()
  if (Array.isArray(input.items)) {
    for (const raw of input.items.slice(0, 500)) {
      if (!raw || typeof raw !== 'object' || !Object.hasOwn(rules, text(raw.rule, 20))) continue
      let id = text(raw.id, 100)
      if (!/^[\w-]{1,80}$/.test(id) || ids.has(id)) id = uid()
      ids.add(id)
      const options = rules[raw.rule].units
      const scope = text(raw.scope, 128)
      clean.items.push({
        id,
        title: text(raw.title, 120).trim() || 'Untitled item',
        rule: raw.rule,
        scope: scope === 'all' || /^(room|floor|finish):.+/.test(scope) ? scope : 'missing',
        unit: options.includes(raw.unit) ? raw.unit : options[0],
        waste: rounded(bounded(raw.waste, 100), 100),
        quantity: rounded(bounded(raw.quantity, 1e7), 100),
        coverage: rules[raw.rule].measure ? rounded(bounded(raw.coverage, 1e7), 1000) : 0,
        rate: rounded(bounded(raw.rate, 1e7), 100),
        taxable: raw.taxable !== false,
      })
    }
  }
  return clean
}

// A line owns its billing unit. Switching the plan ruler never reprices a quote.
const factor = { ft: 1 / 0.3048, 'ft²': 1 / 0.3048 ** 2, 'ft³': 1 / 0.3048 ** 3 }

// Keep caches local to a single takeoff. Measurements cannot outlive plan edits.
export function takeoff(floors) {
  const all = []
  const scopes = new Map([['all', { name: 'Entire project', entries: all }]])
  // Keep a valid zero quantity when the last room with a finish is changed.
  for (const [key, finish] of Object.entries(finishes)) {
    scopes.set('finish:' + key, { name: finish.name + ' · All floors', entries: [] })
  }
  for (const floor of floors) {
    const entries = []
    const floorName = floor.name || 'Unnamed floor'
    scopes.set('floor:' + floor.id, { name: floorName, entries })
    for (const room of floor.rooms) {
      const entry = { floor, room, measured: new Map() }
      const name = floorName + ' / ' + (room.name || 'Unnamed room')
      scopes.set('room:' + room.id, { name, entries: [entry], singleRoom: true })
      scopes.get('finish:' + roomFinish(room))?.entries.push(entry)
      entries.push(entry)
      all.push(entry)
    }
  }
  const cache = new Map()
  return (item) => {
    const scope = scopes.get(item.scope)
    if (!scope) return { scopeName: 'Scope removed', missing: true, base: 0 }
    const key = item.rule === 'ceiling' ? 'floor' : item.rule
    const rule = rules[key]
    const cacheKey = key + '/' + item.scope
    let value = cache.get(cacheKey)
    if (value === undefined && key !== 'manual') {
      value = 0
      for (const { room, floor, measured } of scope.entries) {
        if (rule.opening) {
          // A floor or project owns each fixture once. A single room sees both faces.
          const include = (o) => o.type === rule.opening
          value += scope.singleRoom
            ? sharedOpenings(room, floor, include).count
            : room.openings.filter(include).length
        } else {
          if (!measured.has(key)) measured.set(key, Math.max(0, rule.measure(room, floor)))
          value += measured.get(key)
        }
      }
      cache.set(cacheKey, value)
    }
    const base = key === 'manual' ? item.quantity : value * (factor[item.unit] || 1)
    return { scopeName: scope.name, missing: false, base }
  }
}

export function lineCost(floors, item, measure = takeoff(floors)) {
  const { scopeName, missing, base } = measure(item)
  const needed = base * (1 + item.waste / 100)
  const boxes = item.coverage > 0 && !!rules[item.rule].measure
  // Avoid charging an extra box when decimal arithmetic leaves a sub-ulp remainder.
  const whole = boxes || rules[item.rule].opening
  const required = boxes ? needed / item.coverage : needed
  const quantity = whole ? Math.ceil(required * (1 - 4 * Number.EPSILON)) : rounded(required, 100)
  const amount = rounded(quantity * item.rate, 100)
  return {
    ...item,
    scopeName,
    missing,
    base: rounded(base, 100),
    quantity,
    billUnit: boxes ? 'box' : item.unit,
    amount,
  }
}

export function breakdown(project, measure = takeoff(project.floors)) {
  const estimate = project.estimate ?? blankEstimate()
  const items = estimate.items.map((item) => lineCost(project.floors, item, measure))
  // Accumulate in cents. Tax is rounded once for the taxable portion of the quote.
  let subtotal = 0,
    taxable = 0,
    missing = 0
  for (const item of items) {
    const cents = Math.round(item.amount * 100)
    subtotal += cents
    if (item.taxable) taxable += cents
    if (item.missing) missing++
  }
  const tax = Math.round((taxable * Math.round(estimate.taxRate * 1000)) / 100000)
  return {
    items,
    subtotal: subtotal / 100,
    taxable: taxable / 100,
    tax: tax / 100,
    total: (subtotal + tax) / 100,
    missing,
  }
}

export const total = (project) => breakdown(project).total

// Text from the project must stay text when opened in a spreadsheet.
function csvCell(value) {
  if (typeof value === 'number') return String(value)
  const s = String(value ?? '')
  const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(s) ? "'" + s : s
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function estimateCSV(project) {
  const { estimate } = project
  const { items, subtotal, taxable, tax, total, missing } = breakdown(project)
  if (missing) throw new Error('Review removed rooms or floors before exporting.')
  const rows = [
    ['Project', project.name],
    ['Client', project.client],
    ['Address', project.address],
    ['Estimate', estimate.reference],
    ['Issued', estimate.issued],
    ['Prepared by', estimate.issuer],
    ['Currency', estimate.currency],
    [],
    [
      'Item',
      'Scope',
      'Source',
      'Base quantity',
      'Base unit',
      'Waste %',
      'Coverage per box',
      'Billable quantity',
      'Unit',
      'Rate',
      'Taxable',
      'Amount',
    ],
    ...items.map((i) => [
      i.title,
      i.scopeName,
      rules[i.rule].name,
      i.base,
      i.unit,
      i.waste,
      i.coverage || '',
      i.quantity,
      i.billUnit,
      i.rate,
      i.taxable ? 'Yes' : 'No',
      i.amount,
    ]),
    [],
    ...[
      ['Subtotal', subtotal],
      ['Taxable', taxable],
      ['Tax (' + estimate.taxRate + '%)', tax],
      ['Total', total],
    ].map(([name, value]) => [...Array(10).fill(''), name, value]),
    [],
    ['Notes', estimate.notes],
  ]
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
}
