import { inside, rect, uid } from './geometry.js'
import { item, newFloor, room, sample } from './model.js'

// Snapshot only layout data. No images, change history, or recursive references.
export function snapshot(floor, name, created = Date.now()) {
  const rooms = floor.rooms.map(
    ({ id, name, kind, points, height, openings, items, color, label, finish }) => ({
      id,
      name,
      kind,
      points,
      height,
      openings,
      items,
      color,
      notes: [],
      ...(label ? { label } : {}),
      ...(finish ? { finish } : {}),
    }),
  )
  return structuredClone({
    name: name.trim() || 'Original layout',
    created,
    rooms,
    dimensions: floor.dimensions,
  })
}

export function restoreLayout(floor) {
  const { baseline } = floor
  if (!baseline) return { error: 'Save a layout to compare first.' }
  const { rooms, dimensions } = structuredClone(baseline)
  const byId = new Map(rooms.map((r) => [r.id, r]))
  for (const current of floor.rooms) {
    if (!current.notes.length) continue
    const saved = byId.get(current.id)
    if (!saved || current.notes.some((n) => !inside(n, saved.points)))
      return { error: 'Move the affected notes in ' + current.name + ' before restoring this layout.' }
    saved.notes = current.notes
  }
  return { floor: { ...floor, rooms, dimensions } }
}

export function copyFloor(source, name, includeFurniture = true) {
  const { rooms, dimensions } = snapshot(source, name)
  const next = newFloor(name, rooms)
  next.dimensions = dimensions
  for (const d of dimensions) d.id = uid()
  for (const r of rooms) {
    r.id = uid()
    if (!includeFurniture) r.items = r.items.filter((a) => a.type === 'stairs')
    for (const a of [...r.items, ...r.openings]) a.id = uid()
  }
  return next
}

export function reorderFloor(floors, id, direction) {
  const i = floors.findIndex((f) => f.id === id),
    j = i + direction
  if (i < 0 || !floors[j] || Math.abs(direction) !== 1) return floors
  const next = floors.slice()
  next[i] = floors[j]
  next[j] = floors[i]
  return next
}

export function shiftFloor(floor, dx, dy) {
  const shift = (p) => ({ ...p, x: p.x + dx, y: p.y + dy })
  return {
    ...floor,
    rooms: floor.rooms.map((r) => ({
      ...r,
      points: r.points.map(shift),
      items: r.items.map(shift),
      notes: r.notes.map(shift),
      ...(r.label ? { label: shift(r.label) } : {}),
    })),
    dimensions: floor.dimensions.map((d) => ({ ...d, a: shift(d.a), b: shift(d.b) })),
    ...(floor.underlay ? { underlay: shift(floor.underlay) } : {}),
    ...(floor.baseline ? { baseline: shiftFloor(floor.baseline, dx, dy) } : {}),
    ...(floor.surveys ? { surveys: floor.surveys.map((visit) => shiftFloor(visit, dx, dy)) } : {}),
  }
}

function upperLevel() {
  const opening = (edge, t, width, type = 'door', flip = false) => ({
    id: uid(),
    edge,
    t,
    width,
    type,
    flip,
  })
  const win = (edge, t, width) => opening(edge, t, width, 'window')
  return newFloor('Upper floor', [
    {
      ...room('living', rect(8.2, 0, 5.6, 4.8), 'Family lounge'),
      finish: 'ash',
      label: { x: 12.06, y: 3.32 },
      openings: [win(0, 0.52, 3.2), win(1, 0.4, 1.9), opening(3, 0.19, 0.95)],
      items: [
        item('rug', 10.54, 2.1, 0, 3.2, 2.5),
        item('sofa', 10.46, 0.75),
        item('table', 10.43, 1.88),
        item('chair', 12.46, 1.55, 32),
        item('tv', 10.34, 4.42, 180),
        item('plant', 13.28, 4.23),
      ],
    },
    {
      ...room('hall', rect(5.6, 0, 2.6, 8.4), 'Landing'),
      finish: 'oak',
      openings: [win(0, 0.48, 1.45), win(2, 0.5, 1.35), opening(3, 0.54, 1.2, 'passage')],
      items: [
        item('plant', 6.1, 0.5),
        item('desk', 7.72, 1.55, 90),
        item('chair', 6.71, 1.55, 270),
        item('plant', 6.07, 7.82),
      ],
    },
    {
      ...room('bedroom', rect(8.2, 4.8, 3.7, 3.6), 'Guest room'),
      finish: 'linen',
      label: { x: 10.04, y: 7.61 },
      openings: [win(2, 0.5, 1.82), opening(3, 0.2, 0.9)],
      items: [item('bed', 10.05, 5.98), item('nightstand', 8.8, 5.18), item('nightstand', 11.29, 5.18)],
    },
    {
      ...room('bathroom', rect(11.9, 4.8, 1.9, 3.6), 'En suite'),
      finish: 'slate',
      openings: [win(2, 0.5, 0.88), opening(3, 0.28, 0.8)],
      label: { x: 12.86, y: 6.37 },
      items: [
        item('shower', 12.53, 5.44),
        item('sink', 13.42, 7.04, 90),
        item('toilet', 13.37, 7.96, 90),
      ],
    },
  ])
}

export function exampleProject() {
  const project = sample()
  const floor = project.floors[0]
  const choices = ['oak', 'stone', 'ash', 'linen', 'ash', 'slate', 'oak']
  floor.rooms.forEach((r, i) => {
    r.finish = choices[i]
  })
  const original = snapshot(floor, 'Before renovation', 0)
  const [living, kitchen, , , study] = original.rooms
  // The old partition was half a metre closer to the sofa. Both room
  // outlines keep the same wall and their existing identifiers.
  living.points = rect(0, 0, 5.6, 4.3)
  kitchen.points = rect(0, 4.3, 5.6, 4.1)
  living.openings = living.openings.map((o) =>
    o.type === 'passage' ? { ...o, type: 'door', width: 0.88 } : o,
  )
  living.items = living.items.filter((i) => i.type !== 'plant' && i.type !== 'chair')
  living.finish = 'linen'
  kitchen.items = kitchen.items.filter((i) => i.type !== 'dining')
  kitchen.finish = 'slate'
  study.items = study.items.filter((i) => i.type === 'plant')
  study.name = 'Spare room'
  study.kind = 'other'
  study.color = '#f2e7dc'
  study.finish = 'walnut'
  floor.baseline = original
  project.floors.push(upperLevel())
  // Demonstrate a finish-specific takeoff at illustrative rates per m².
  const [flooring, ...other] = project.estimate.items
  const prices = { oak: 48, ash: 41, walnut: 59, stone: 35, slate: 52, linen: 23 }
  project.estimate.items = [
    ...Object.entries(prices).map(([key, rate]) => ({
      ...flooring,
      id: uid(),
      title: key[0].toUpperCase() + key.slice(1) + ' flooring',
      rate,
      scope: 'finish:' + key,
    })),
    ...other,
  ]
  return project
}
