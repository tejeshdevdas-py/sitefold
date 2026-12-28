import { compareLayouts } from './comparison.js'
import { breakdown, takeoff } from './costing.js'
import { estimateDelta } from './estimateDelta.js'
import { finishes, roomFinish } from './finishes.js'
import {
  areaText,
  bounds,
  commonLength,
  dist,
  edges,
  factor,
  lengthText,
  openingLine,
} from './geometry.js'
import { furniture } from './model.js'
import { money } from './assistantActions.js'
import { labelOf, normalize, ref, roomKind, scopeLabel, scopeRooms, unique } from './assistantScope.js'

const row = (label, value, note) => ({ label, value, note })
const count = (n, noun, plural = noun + 's') => n + ' ' + (n === 1 ? noun : plural)
const number = (n) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n)
const shown = 12

export const metrics = {
  area: { name: 'Floor area', rule: 'floor', power: 2 },
  walls: { name: 'Paintable wall area', rule: 'walls', power: 2 },
  ceiling: { name: 'Ceiling area', rule: 'ceiling', power: 2 },
  height: { name: 'Ceiling height', power: 1, room: true },
  perimeter: { name: 'Perimeter', rule: 'perimeter', power: 1 },
  trim: { name: 'Baseboard length', rule: 'trim', power: 1 },
  volume: { name: 'Room volume', rule: 'volume', power: 3 },
  width: { name: 'Plan width', power: 1, room: true },
  depth: { name: 'Plan depth', power: 1, room: true },
  doors: { name: 'Doors', opening: 'door' },
  windows: { name: 'Windows', opening: 'window' },
  passages: { name: 'Passages', opening: 'passage' },
  dimensions: { name: 'Dimensions', room: true },
  planDimensions: { name: 'Drawn dimensions' },
  rooms: { name: 'Rooms' },
  floors: { name: 'Floors' },
  furniture: { name: 'Furniture and fixtures' },
  finish: { name: 'Floor finish', room: true },
}

export function formatted(value, metric, unit) {
  if (metric === 'money') return money(value, unit)
  const { power } = metrics[metric] ?? {}
  if (power === 1) return lengthText(value, unit)
  if (power === 2) return areaText(value, unit)
  if (power === 3) return number(value * factor(unit) ** 3) + ' ' + unit + '³'
  return number(value)
}

function measuredOpenings(rooms, entries, type) {
  const direct = new Set(rooms.map(({ id }) => id))
  const found = new Map()
  for (const { room, floor } of rooms) {
    for (const opening of room.openings.filter((o) => o.type === type))
      found.set(opening.id, { opening, room, floor, visibleIn: room })
  }
  for (const { room, floor } of entries.filter((entry) => entry.type === 'room')) {
    const walls = edges(room.points)
    if (room.openings.length) {
      for (const opening of room.openings.filter((o) => o.type === type))
        found.set(opening.id, { opening, room, floor, visibleIn: room })
    }
    for (const neighbor of floor.rooms) {
      if (direct.has(neighbor.id)) continue
      for (const opening of neighbor.openings) {
        if (opening.type !== type || found.has(opening.id)) continue
        const line = openingLine(neighbor, opening)
        if (walls.some((wall) => commonLength(wall, line) > 1e-7))
          found.set(opening.id, { opening, room: neighbor, floor, visibleIn: room })
      }
    }
  }
  return [...found.values()]
}

function scalar(rooms, entries, context, metric) {
  const spec = metrics[metric]
  if (spec.rule) {
    if (entries.length === 1) {
      const [entry] = entries
      return context.measure({
        rule: spec.rule,
        scope: entry.type === 'project' ? 'all' : entry.type + ':' + entry.id,
      }).base
    }
    return rooms.reduce(
      (sum, { id }) => sum + context.measure({ rule: spec.rule, scope: 'room:' + id }).base,
      0,
    )
  }
  if (spec.opening) return measuredOpenings(rooms, entries, spec.opening).length
  if (metric === 'rooms') return rooms.length
  if (metric === 'floors')
    return new Set([
      ...rooms.map(({ floor }) => floor.id),
      ...entries.flatMap((e) =>
        e.type === 'project' ? context.index.floors.map((f) => f.id) : e.type === 'floor' ? [e.id] : [],
      ),
    ]).size
  if (metric === 'planDimensions') return sumDimensions(entries, context).length
  if (metric === 'furniture') return rooms.reduce((sum, { room }) => sum + room.items.length, 0)
  const room = rooms[0]?.room
  if (!room) return null
  if (metric === 'height') return room.height
  if (metric === 'width') return bounds(room.points).w
  if (metric === 'depth') return bounds(room.points).d
  return null
}

function sumDimensions(entries, { index }) {
  const floors = entries.some(({ type }) => type === 'project')
    ? index.floors
    : index.floors.filter(({ id }) => entries.some((entry) => entry.floor.id === id))
  return floors.flatMap(({ floor, name }) =>
    floor.dimensions.map((dimension, i) => ({
      length: dist(dimension.a, dimension.b),
      label: name + ' · Dimension ' + (i + 1),
    })),
  )
}

function sourceRows(entries) {
  return entries
    .filter((e) => e.type !== 'project')
    .slice(0, 6)
    .map((e) => ({ ...ref(e), label: labelOf(e), floorId: e.floor.id }))
}

function numberRows(rooms, entries, metric, context, unit) {
  const spec = metrics[metric]
  if (spec.opening)
    return measuredOpenings(rooms, entries, spec.opening)
      .slice(0, shown)
      .map(({ opening, room, visibleIn }) =>
        row(
          visibleIn.name,
          lengthText(opening.width, unit),
          room !== visibleIn ? 'Shared opening drawn in ' + room.name : 'Wall ' + (opening.edge + 1),
        ),
      )
  if (metric === 'planDimensions')
    return sumDimensions(entries, context)
      .slice(0, shown)
      .map(({ label, length }) => row(label, lengthText(length, unit)))
  if (metric === 'furniture') {
    const counts = new Map()
    for (const { room } of rooms) {
      for (const item of room.items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, shown)
      .map(([type, value]) => row(furniture[type]?.[0] ?? type, number(value)))
  }
  if (['rooms', 'floors'].includes(metric))
    return (
      metric === 'rooms'
        ? rooms
        : context.index.floors.filter((e) =>
            entries.some((entry) => entry.type === 'project' || entry.floor.id === e.floor.id),
          )
    )
      .slice(0, shown)
      .map((e) => row(e.name, e.type === 'room' ? e.floor.name : count(e.floor.rooms.length, 'room')))
  if (rooms.length <= 1) return []
  const breakdownEntries =
    entries.length === 1 && entries[0].type === 'project' && context.index.floors.length > 1
      ? context.index.floors
      : rooms
  return breakdownEntries
    .slice(0, shown)
    .map((e) =>
      row(
        labelOf(e),
        formatted(scalar(scopeRooms([e], context.index), [e], context, metric), metric, unit),
      ),
    )
}

function measurements(request, entries, context) {
  const { metric, unit } = request
  const spec = metrics[metric]
  const label = scopeLabel(entries)
  const rooms = scopeRooms(entries, context.index)
  const sources = sourceRows(
    entries.length === 1 && entries[0].type === 'project' ? context.index.floors : entries,
  )
  if (!rooms.length && !['rooms', 'floors', 'planDimensions'].includes(metric))
    return {
      title: 'No measured rooms',
      text: 'Add a room to ' + label + ' to calculate ' + spec.name.toLowerCase() + '.',
      sources,
    }
  if (spec.room && (rooms.length > 1 || ['dimensions', 'finish'].includes(metric))) {
    const rows = rooms.slice(0, shown).map((e) => {
      const box = bounds(e.room.points)
      const value =
        metric === 'finish'
          ? finishes[roomFinish(e.room)].name
          : metric === 'dimensions'
            ? lengthText(box.w, unit) + ' × ' + lengthText(box.d, unit)
            : formatted(scalar([e], [e], context, metric), metric, unit)
      return row(
        labelOf(e),
        value,
        metric === 'dimensions' ? 'Ceiling ' + lengthText(e.room.height, unit) : null,
      )
    })
    return {
      title: spec.name,
      text:
        metric === 'dimensions' ? 'Width and depth use plan-aligned bounds around each room.' : label,
      rows,
      sources,
    }
  }
  const value = scalar(rooms, entries, context, metric)
  const detail = {
    walls: 'The takeoff subtracts drawn openings using Sitefold’s standard opening heights.',
    trim: 'The takeoff subtracts drawn doors and passages.',
    width: 'Width uses the plan-aligned horizontal bounds.',
    depth: 'Depth uses the plan-aligned vertical bounds.',
  }[metric]
  return {
    title: request.openingWidths
      ? spec.name.slice(0, -1) + ' widths · ' + value + ' measured'
      : spec.name + ' · ' + formatted(value, metric, unit),
    text: label,
    rows: numberRows(rooms, entries, metric, context, unit),
    detail,
    sources,
    quantity: request.openingWidths ? undefined : { value, metric, unit },
  }
}

function comparisons(request, entries, context) {
  const { metric, unit, kind, rankFloors, percent } = request
  const spec = metrics[metric]
  if (['dimensions', 'finish'].includes(metric))
    return {
      title: 'Choose a measurement to compare',
      text: 'Try floor area, ceiling height or window count.',
    }
  const scope = scopeRooms(entries, context.index)
  const pool =
    kind === 'compare'
      ? entries
      : rankFloors
        ? context.index.floors.filter((e) =>
            entries.some((s) => s.type === 'project' || s.floor.id === e.id),
          )
        : scope
  const measured = pool.flatMap((entry) => {
    const rooms = scopeRooms([entry], context.index)
    if (spec.room && rooms.length !== 1) return []
    const value = scalar(rooms, [entry], context, metric)
    return Number.isFinite(value) ? [{ entry, value }] : []
  })
  if (measured.length < (kind === 'compare' ? 2 : 1))
    return {
      title: 'Choose comparable rooms or floors',
      text: 'For example, “Compare the kitchen and living room by floor area.”',
    }
  const ascending = kind === 'smallest'
  measured.sort((a, b) => (ascending ? a.value - b.value : b.value - a.value))
  const [first, second] = measured
  const focus = measured.filter(({ value }) => Math.abs(value - first.value) < 1e-6)
  const delta = second ? first.value - second.value : 0
  const ranking =
    kind === 'compare'
      ? ''
      : metric === 'area'
        ? ascending
          ? 'Smallest by '
          : 'Largest by '
        : ascending
          ? 'Lowest '
          : 'Highest '
  const formattedDifference = formatted(delta, metric, unit)
  const percentText = delta && second.value > 0 ? number((100 * delta) / second.value) + '%' : null
  const comparison =
    focus.length > 1
      ? count(focus.length, 'place') + ' tied'
      : kind === 'compare' && second
        ? percent && percentText
          ? percentText + ' greater than ' + labelOf(second.entry)
          : formattedDifference + ' more than ' + labelOf(second.entry)
        : ''
  return {
    title:
      ranking +
      (ranking ? spec.name.toLowerCase() : spec.name) +
      ' · ' +
      formatted(first.value, metric, unit),
    text: labelOf(first.entry) + (comparison ? ' · ' + comparison : ''),
    rows: measured
      .slice(0, shown)
      .map(({ entry, value }) => row(labelOf(entry), formatted(value, metric, unit))),
    sources: sourceRows(measured.map(({ entry }) => entry)),
    quantity: { value: first.value, metric, unit },
  }
}

function overview(request, entries, context) {
  const { project, index } = context
  const rooms = scopeRooms(entries, index)
  const floors = index.floors.filter((e) =>
    entries.some((entry) => entry.type === 'project' || entry.floor.id === e.id),
  )
  const label = scopeLabel(entries)
  const total = rooms.length ? scalar(rooms, entries, context, 'area') : 0
  const single = entries.length === 1 && entries[0].type === 'room' ? rooms[0] : null
  const projectWide = entries.some(({ type }) => type === 'project')
  const rows = single
    ? [
        row('Room type', roomKind(single.room)),
        row('Ceiling height', lengthText(single.room.height, request.unit)),
        row('Floor finish', finishes[roomFinish(single.room)].name),
        row('Field notes', number(single.room.notes.length)),
      ]
    : floors
        .slice(0, shown)
        .map(({ floor, name }) =>
          row(name, count(rooms.filter((e) => e.floor.id === floor.id).length, 'room')),
        )
  if (projectWide && project.address) rows.push(row('Address', project.address))
  if (projectWide && project.client) rows.push(row('Client', project.client))
  return {
    title: label,
    text:
      (single ? '' : count(rooms.length, 'room') + ' · ' + count(floors.length, 'floor') + ' · ') +
      areaText(total, request.unit) +
      ' floor area',
    rows,
    sources: sourceRows(single ? [single] : floors),
    quantity: { value: total, metric: 'area', unit: request.unit },
  }
}

function notes(request, entries, context) {
  const words = normalize(request.search).split(' ').filter(Boolean)
  const rooms = scopeRooms(entries, context.index)
  const records = rooms.flatMap((entry) => entry.room.notes.map((note) => ({ entry, note })))
  const matches = records.filter(({ note }) => {
    const content = normalize([note.title, note.text, note.status].join(' '))
    return (
      words.every((word) => content.includes(word)) &&
      (!request.noteStatus || normalize(note.status) === request.noteStatus)
    )
  })
  const label = scopeLabel(entries)
  return {
    title: matches.length ? count(matches.length, 'field note') : 'No matching field notes',
    text: label + (request.search ? ' · “' + request.search + '”' : ''),
    rows: matches
      .slice(0, shown)
      .map(({ entry, note }) =>
        row(
          note.title || 'Field observation',
          labelOf(entry),
          [note.status, note.text.slice(0, 700)].filter(Boolean).join(' · '),
        ),
      ),
    detail: matches.length > shown ? 'Showing the first ' + shown + ' matches.' : null,
    sources: sourceRows(unique(matches.map(({ entry }) => entry))),
    tool: 'notes',
  }
}

function costs(request, entries, context) {
  const { project, index } = context
  const { currency } = project.estimate
  const result = breakdown(project, context.measure)
  if (!result.items.length)
    return { title: 'No estimate lines yet', text: scopeLabel(entries), tool: 'estimate' }
  const all = entries.some((e) => e.type === 'project')
  const measured = new Set(entries.filter((e) => e.type === 'floor').map((e) => e.floor.id))
  const rooms = new Set(scopeRooms(entries, index).map(({ id }) => id))
  const included = result.items.filter(
    ({ scope }) =>
      all ||
      [...measured].some((id) => scope === 'floor:' + id) ||
      (scope.startsWith('room:') && rooms.has(scope.slice(5))),
  )
  const filter = normalize(request.search)
  const lines = included.filter(({ title }) => !filter || normalize(title).includes(filter))
  const valid = lines.filter(({ missing }) => !missing)
  const subtotal = valid.reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100
  const full = all && !filter && !result.missing
  const rows = lines
    .slice(0, shown)
    .map((item) =>
      row(
        item.title,
        item.missing ? 'Scope removed' : money(item.amount, currency),
        item.scopeName +
          ' · ' +
          item.quantity +
          ' ' +
          item.billUnit +
          ' at ' +
          money(item.rate, currency),
      ),
    )
  if (full) {
    rows.unshift(
      row('Subtotal', money(result.subtotal, currency)),
      row('Tax', money(result.tax, currency)),
    )
  }
  const details = []
  if (result.missing)
    details.push(count(result.missing, 'estimate line') + ' with removed scopes need review.')
  if (!all && result.items.length > included.length)
    details.push(
      'The subtotal includes lines assigned directly to the selected rooms and floors. Broader estimate lines stay in the project total.',
    )
  if (lines.length > shown) details.push('Showing the first ' + shown + ' lines.')
  return {
    title: !valid.length
      ? 'No matching estimate lines'
      : (full ? 'Estimate total' : 'Subtotal before tax') +
        ' · ' +
        money(full ? result.total : subtotal, currency),
    text: scopeLabel(entries) + (filter ? ' · ' + request.search : ''),
    rows,
    detail: details.join(' '),
    sources: sourceRows(entries),
    quantity: valid.length
      ? { value: full ? result.total : subtotal, metric: 'money', unit: currency }
      : undefined,
    tool: 'estimate',
  }
}

function changes(request, entries, context) {
  const { project, index } = context
  const projectOnly = entries.some((entry) => entry.type === 'project')
  const floors = index.floors.filter(
    ({ id }) => projectOnly || entries.some(({ floor }) => floor.id === id),
  )
  const roomIds = new Set(entries.filter(({ type }) => type === 'room').map(({ id }) => id))
  const rows = []
  const missing = []
  const sources = []
  for (const entry of floors) {
    const { floor } = entry
    const saved = [floor.baseline, ...(floor.surveys ?? [])].filter(Boolean)
    const named = saved.find((s) => {
      const name = normalize(s.name)
      return name && (' ' + request.words + ' ').includes(' ' + name + ' ')
    })
    const before =
      named ??
      (request.namedSnapshot
        ? null
        : request.latestVisit
          ? floor.surveys?.at(-1)
          : (floor.baseline ?? floor.surveys?.at(-1)))
    if (!before) {
      missing.push(entry.name)
      continue
    }
    sources.push(entry)
    if (request.kind === 'costChanges') {
      const change = estimateDelta(project, { ...floor, baseline: before })
      if (!change || change.total == null) {
        rows.push(
          row(
            entry.name,
            'Cost comparison unavailable',
            change?.missing.length
              ? 'Review removed estimate scopes.'
              : 'Add estimate lines before comparing.',
          ),
        )
        continue
      }
      rows.push(
        row(
          entry.name + ' · ' + before.name,
          money(change.before, change.currency) + ' → ' + money(change.now, change.currency),
          money(change.total, change.currency) + ' change including tax',
        ),
      )
      rows.push(
        ...change.lines
          .slice(0, 6)
          .map((line) =>
            row(
              line.title,
              money(line.delta, change.currency),
              line.before + ' → ' + line.now + ' ' + line.unit,
            ),
          ),
      )
      continue
    }
    const delta = compareLayouts(before, floor)
    const list = delta.rooms.filter(
      ({ id }) =>
        projectOnly ||
        !roomIds.size ||
        roomIds.has(id) ||
        entries.some((e) => e.type === 'floor' && e.id === entry.id),
    )
    rows.push(
      row(
        entry.name + ' · ' + before.name,
        count(list.length, 'changed room'),
        delta.dimensions.length ? count(delta.dimensions.length, 'changed plan dimension') : null,
      ),
    )
    for (const item of list) {
      const { before: old, after: current } = item
      const notes = [...item.changes]
      if (item.beforeArea !== item.afterArea)
        notes.push(
          areaText(item.beforeArea, request.unit) + ' → ' + areaText(item.afterArea, request.unit),
        )
      if (item.items.length) notes.push(count(item.items.length, 'fixture change'))
      if (item.openings.length) notes.push(count(item.openings.length, 'opening change'))
      rows.push(row((current ?? old).name, item.status, notes.join(' · ')))
    }
  }
  return {
    title: sources.length
      ? request.kind === 'costChanges'
        ? 'Estimate change from saved layout'
        : 'Changes from saved layout'
      : 'No matching saved layout',
    text: scopeLabel(entries),
    rows: rows.slice(0, shown),
    detail: [
      missing.length ? 'No matching saved layout for ' + missing.join(', ') + '.' : '',
      request.kind === 'costChanges'
        ? 'Each comparison uses the current project rates and changes one floor at a time.'
        : '',
      rows.length > shown ? 'Showing the first ' + shown + ' changes.' : '',
    ]
      .filter(Boolean)
      .join(' '),
    sources: sourceRows(sources),
    tool: 'visits',
  }
}

export function measureContext(project, index) {
  return { project, index, measure: takeoff(project.floors) }
}

export function projectAnswer(request, entries, context) {
  if (request.kind === 'wallLength') {
    const rooms = scopeRooms(entries, context.index)
    if (rooms.length !== 1)
      return { title: 'Choose one room', text: 'Wall numbers refer to the outline of one room.' }
    const [entry] = rooms
    const wall = edges(entry.room.points)[request.wall - 1]
    if (!wall)
      return {
        title: 'Wall ' + request.wall + ' is absent',
        text: labelOf(entry) + ' has ' + count(entry.room.points.length, 'wall') + '.',
      }
    const value = dist(...wall)
    return {
      title: 'Wall ' + request.wall + ' · ' + lengthText(value, request.unit),
      text: labelOf(entry),
      sources: sourceRows(rooms),
      quantity: { value, metric: 'perimeter', unit: request.unit },
    }
  }
  if (request.kind === 'notes') return notes(request, entries, context)
  if (request.kind === 'cost') return costs(request, entries, context)
  if (['changes', 'costChanges'].includes(request.kind)) return changes(request, entries, context)
  if (request.kind === 'overview') return overview(request, entries, context)
  if (['compare', 'largest', 'smallest'].includes(request.kind))
    return comparisons(request, entries, context)
  return measurements(request, entries, context)
}
