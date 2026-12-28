import { uid, pt, rect, clockwise, validPoly, overlaps, fitsOpening, inside } from './geometry.js'
import { blankEstimate, sampleEstimate, validateEstimate } from './costing.js'
import { finishes } from './finishes.js'
import { readExterior } from './exterior.js'
import { readCameraRoom } from './cameraRoom.js'

export const types = {
  living: ['Living room', '#e1efdf'],
  kitchen: ['Kitchen', '#f9ebce'],
  bedroom: ['Bedroom', '#dee8fa'],
  bathroom: ['Bathroom', '#d8eff1'],
  office: ['Office', '#ede4f6'],
  hall: ['Hallway', '#efeee9'],
  dining: ['Dining room', '#f9e3da'],
  laundry: ['Laundry', '#d8eaf0'],
  balcony: ['Balcony', '#eaf1d5'],
  other: ['Room', '#f2e7dc'],
}
export const furniture = {
  stairs: ['Stairs', 3.2, 1],
  sofa: ['Sofa', 2.45, 0.94],
  bed: ['Bed', 1.8, 2.1],
  dining: ['Dining set', 2.2, 1.9],
  chair: ['Armchair', 0.84, 0.85],
  table: ['Coffee table', 1.18, 0.62],
  desk: ['Desk', 1.55, 0.72],
  plant: ['Plant', 0.62, 0.62],
  tv: ['TV console', 1.9, 0.45],
  wardrobe: ['Wardrobe', 1.7, 0.58],
  nightstand: ['Nightstand', 0.48, 0.46],
  counter: ['Cabinet', 1.3, 0.65],
  fridge: ['Fridge', 0.78, 0.74],
  sink: ['Sink', 0.86, 0.55],
  stove: ['Stove', 0.78, 0.62],
  bath: ['Bath', 1.7, 0.82],
  toilet: ['Toilet', 0.46, 0.72],
  shower: ['Shower', 1, 1],
  rug: ['Rug', 3.3, 2.35],
}
export const item = (type, x, y, angle = 0, w = furniture[type][1], d = furniture[type][2]) => ({
  id: uid(),
  type,
  x,
  y,
  w,
  d,
  angle,
})
const door = (edge, t, width = 0.9, flip = false) => ({ id: uid(), type: 'door', edge, t, width, flip })
const win = (edge, t, width = 1.8) => ({ ...door(edge, t, width), type: 'window' })
const gap = (edge, t, width) => ({ ...door(edge, t, width), type: 'passage' })
export const room = (kind, points, name = types[kind][0]) => ({
  id: uid(),
  kind,
  color: types[kind][1],
  name,
  points: clockwise(points),
  height: 2.7,
  openings: [],
  items: [],
  notes: [],
})
export const newFloor = (name, rooms = []) => ({ id: uid(), name, rooms, dimensions: [] })
export const newProject = (name, address = '', client = '') => ({
  id: uid(),
  name,
  address,
  client,
  floors: [newFloor('Ground floor')],
  estimate: blankEstimate(),
})
export function sample() {
  const p = newProject('Willow Residence', '28 Willow Lane', 'Alex Morgan')
  const rooms = [
    {
      ...room('living', rect(0, 0, 5.6, 4.8), 'Living Room'),
      label: pt(3.82, 2.1),
      openings: [win(0, 0.51, 2.6), win(3, 0.46, 1.95), gap(2, 0.3, 1.74), door(1, 0.833, 0.92, true)],
      items: [
        item('rug', 1.84, 2.1, 90, 3.2, 2.52),
        item('sofa', 0.79, 2.13, 270, 2.68),
        item('table', 2.04, 2.1, 90, 1.29, 0.68),
        item('plant', 0.56, 4.21),
        item('chair', 2.67, 0.76, 22),
        item('tv', 5.26, 1.82, 90, 2.07, 0.42),
      ],
    },
    {
      ...room('kitchen', rect(0, 4.8, 5.6, 3.6)),
      label: pt(2.94, 5.58),
      openings: [win(2, 0.66, 1.9), win(3, 0.5, 1.4), door(1, 0.55, 0.88)],
      items: [
        item('counter', 0.46, 6.76, 270, 2.41, 0.68),
        item('counter', 2.18, 7.94, 0, 2.76, 0.68),
        item('fridge', 0.5, 5.36, 270),
        item('stove', 0.46, 6.67, 270),
        item('sink', 1.82, 7.93),
        item('dining', 3.42, 6.77, 0, 1.96, 1.55),
      ],
    },
    {
      ...room('bedroom', rect(9.6, 0, 4.2, 4.2), 'Main Bedroom'),
      label: pt(11.62, 3.06),
      openings: [win(1, 0.48, 2.18), win(0, 0.55, 1.48), door(3, 0.125, 0.86, true)],
      items: [
        item('rug', 11.7, 1.59, 0, 2.78, 1.96),
        item('bed', 11.7, 1.21, 0, 1.95, 2.1),
        item('nightstand', 10.34, 0.46),
        item('nightstand', 13.05, 0.46),
        item('wardrobe', 12.46, 3.85, 180, 2.2, 0.46),
        item('plant', 13.29, 3.12, 0, 0.53, 0.53),
      ],
    },
    {
      ...room('bedroom', rect(9.6, 4.2, 4.2, 4.2), 'Bedroom 2'),
      label: pt(10.91, 6.54),
      openings: [win(1, 0.45, 1.85), win(2, 0.55, 1.66), door(3, 0.862, 0.9)],
      items: [
        item('bed', 12.72, 6.61, 90, 1.53, 1.91),
        item('nightstand', 13.38, 5.47),
        item('wardrobe', 12, 4.65, 0, 2.65, 0.6),
        item('plant', 10.16, 7.84, 0.0, 0.55, 0.55),
      ],
    },
    {
      ...room('office', rect(5.6, 0, 4, 3.2), 'Study'),
      label: pt(8.27, 1.85),
      openings: [win(0, 0.45, 1.75), door(2, 0.66, 0.85, true)],
      items: [
        item('desk', 6.15, 1.12, 270, 1.75, 0.77),
        item('chair', 6.94, 1.13, 90, 0.64, 0.67),
        item('plant', 9.07, 0.53),
        item('wardrobe', 8.49, 2.86, 180, 1.85, 0.42),
      ],
    },
    {
      ...room('bathroom', rect(7.25, 5.35, 2.35, 3.05)),
      label: pt(8.43, 6.97),
      openings: [door(3, 0.7, 0.84), win(2, 0.48, 1.1)],
      items: [
        item('bath', 8.43, 7.87, 180, 1.99, 0.78),
        item('sink', 8.04, 5.8, 0, 0.78, 0.49),
        item('toilet', 9.1, 5.86),
      ],
    },
    {
      ...room('hall', [
        pt(5.6, 3.2),
        pt(9.6, 3.2),
        pt(9.6, 5.35),
        pt(7.25, 5.35),
        pt(7.25, 8.4),
        pt(5.6, 8.4),
      ]),
      label: pt(7.64, 4.35),
      openings: [door(4, 0.5, 1.05, true)],
      items: [item('plant', 8.94, 4.22, 0, 0.49, 0.49)],
    },
  ]
  p.floors[0].rooms = rooms
  p.estimate = sampleEstimate(p.floors)
  return p
}

// Files never carry executable markup or externally hosted attachments.
const str = (a, max = 160) => (typeof a === 'string' ? a.slice(0, max) : '')
function number(a, min = -10000, max = 10000) {
  if (!Number.isFinite(a) || a < min || a > max) throw Error('Value outside supported range')
  return a
}
const point = (p) => pt(number(p.x), number(p.y))
function image(src) {
  if (
    typeof src !== 'string' ||
    src.length > 9000000 ||
    !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(src)
  )
    throw Error('Invalid photo')
  return src
}
function array(a, limit) {
  if (!Array.isArray(a) || a.length > limit) throw Error('Invalid collection')
  return a
}
export function readProject(value) {
  const ids = new Set()
  const p = {
    ...newProject(str(value.name) || 'Imported project', str(value.address), str(value.client)),
    estimate: validateEstimate(value.estimate),
  }
  const sources = array(value.floors, 50)
  if (value.exterior != null) p.exterior = readExterior(value.exterior)
  p.floors = sources.map((f) => readFloor(f, ids))
  if (!p.floors.length) throw Error('No floors')
  // A snapshot can reuse identifiers from its own layout, but must never
  // shadow other storeys, retained field notes, or a different snapshot.
  for (const [i, floor] of p.floors.entries()) {
    const saved = sources[i].baseline
    if (saved == null) continue
    const local = new Set()
    const { name, rooms, dimensions } = readFloor({ ...saved, id: floor.id }, local, true)
    const own = new Set(floor.dimensions.map((d) => d.id))
    for (const r of floor.rooms) {
      own.add(r.id)
      for (const a of [...r.items, ...r.openings]) own.add(a.id)
    }
    for (const id of local) {
      if (id === floor.id) continue
      if (ids.has(id) && !own.has(id)) throw Error('Conflicting snapshot identifier')
      ids.add(id)
    }
    floor.baseline = { name, rooms, dimensions, created: number(saved.created, 0, 8640000000000000) }
  }
  return p
}
function readFloor(f, ids, snapshot = false) {
  function id(i) {
    if (typeof i !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(i) || ids.has(i))
      throw Error('Invalid identifier')
    ids.add(i)
    return i
  }
  const floor = {
    id: id(f.id),
    name: str(f.name),
    rooms: [],
    dimensions: array(f.dimensions, 500).map((l) => ({ id: id(l.id), a: point(l.a), b: point(l.b) })),
  }
  if (!snapshot && f.rise != null) floor.rise = number(f.rise, 1.8, 7)
  if (!snapshot && f.surveys != null) {
    const seen = new Set()
    floor.surveys = array(f.surveys, 24).map((entry) => {
      const { id, name, rooms, dimensions } = readFloor(entry, new Set(), true)
      if (seen.has(id)) throw Error('Duplicate visit')
      seen.add(id)
      return { id, name, rooms, dimensions, created: number(entry.created, 0, 8640000000000000) }
    })
  }
  if (!snapshot && f.appliedChanges != null) {
    floor.appliedChanges = array(f.appliedChanges, 200).map((v) => {
      if (typeof v !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(v))
        throw Error('Invalid change identifier')
      return v
    })
  }
  if (f.underlay && !snapshot) {
    const u = f.underlay
    floor.underlay = { ...point(u), src: image(u.src), w: number(u.w, 0.01), h: number(u.h, 0.01) }
    if (u.angle != null) floor.underlay.angle = number(u.angle)
    if (u.hidden === true) floor.underlay.hidden = true
  }
  for (const v of array(f.rooms, 500)) {
    const points = array(v.points, 200).map(point)
    if (!validPoly(points) || floor.rooms.some((a) => overlaps(a.points, points)))
      throw Error('Invalid room outline')
    const r = room(Object.hasOwn(types, v.kind) ? v.kind : 'other', points, str(v.name))
    r.id = id(v.id)
    if (typeof v.finish === 'string' && Object.hasOwn(finishes, v.finish)) r.finish = v.finish
    if (typeof v.color === 'string' && /^#[a-fA-F0-9]{6}$/.test(v.color)) r.color = v.color
    r.height = number(v.height, 0.1, 100)
    if (v.camera != null) r.camera = readCameraRoom(v.camera)
    if (v.label && inside(point(v.label), points)) r.label = point(v.label)
    r.items = array(v.items, 500).map((a) => {
      if (typeof a.type !== 'string' || !Object.hasOwn(furniture, a.type))
        throw Error('Invalid fixture')
      const fixture = {
        id: id(a.id),
        type: a.type,
        ...point(a),
        w: number(a.w, 0.01),
        d: number(a.d, 0.01),
        angle: number(a.angle),
      }
      if (a.type === 'stairs') {
        if (a.stairRole != null) {
          if (!['up', 'down', 'both'].includes(a.stairRole)) throw Error('Invalid stair connection')
          fixture.stairRole = a.stairRole
        }
        if (a.stairUncertain != null) {
          if (typeof a.stairUncertain !== 'boolean') throw Error('Invalid stair direction')
          fixture.stairUncertain = a.stairUncertain
        }
      }
      return fixture
    })
    r.notes = snapshot
      ? []
      : array(v.notes, 300).map((a) => ({
          id: id(a.id),
          ...point(a),
          title: str(a.title),
          text: str(a.text, 5000),
          photo: a.photo ? image(a.photo) : '',
          status: str(a.status, 24),
        }))
    floor.rooms.push(r)
    for (const a of array(v.openings, 300)) {
      const o = {
        id: id(a.id),
        type: a.type,
        width: number(a.width, 0.15),
        edge: number(a.edge, 0, points.length - 1),
        t: number(a.t, 0, 1),
        flip: !!a.flip,
      }
      if (
        !Number.isInteger(o.edge) ||
        !['door', 'window', 'passage'].includes(o.type) ||
        !fitsOpening(r, o, floor.rooms)
      )
        throw Error('Invalid opening')
      r.openings.push(o)
    }
  }
  return floor
}
