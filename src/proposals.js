import { area, edges, dist } from './geometry.js'
import { furnishRooms } from './layout.js'
import { moveWall, wallGroup } from './walls.js'
import { roomError, placeOpening, replace } from './operations.js'
import { finishes } from './finishes.js'
import { accessStudy } from './fieldTools.js'

const put = (floor, r) => ({ ...floor, rooms: replace(floor.rooms, r) })
export function partitions(floor, r, step) {
  const options = []
  if (!(step >= 0.01 && step <= 5)) return []
  for (let i = 0; i < r.points.length; i++) {
    const group = wallGroup(floor.rooms, r.id, i)
    if (group.linked.size < 2) continue
    for (const amount of [step, -step]) {
      const { rooms, error } = moveWall(group, amount)
      if (!error)
        options.push({
          name: 'Wall ' + (i + 1) + (amount > 0 ? ' outward' : ' inward'),
          floor: { ...floor, rooms },
          delta: area(rooms.find((t) => t.id === r.id).points) - area(r.points),
        })
    }
  }
  return options.sort((a, b) => b.delta - a.delta)
}

const stationary = new Set(['stairs', 'counter', 'sink', 'stove', 'fridge', 'toilet', 'bath', 'shower'])
export const isStationaryFixture = (item) => stationary.has(item.type)
function emptyRoom(r) {
  return { ...r, items: r.items.filter(isStationaryFixture) }
}

export function optionsFor(floor, r, budget, price, width = 0.9) {
  if (!Number.isFinite(price) || !Number.isFinite(budget) || price <= 0 || budget < price)
    throw Error('Set a budget that covers at least one piece.')
  const empty = emptyRoom(r)
  if (empty.items.length)
    throw Error(
      'This room contains fixed fixtures. Choose a room without fixed fixtures or stairs for automatic furnishing.',
    )
  const proposals = new Map()
  const source = replace(floor.rooms, empty)
  for (let variant = 0; variant < 8; variant++) {
    const arranged = furnishRooms(source, variant, r.id).find((o) => o.id === r.id)
    const items = arranged.items.slice(0, Math.floor(budget / price))
    if (!items.length) continue
    const room = { ...r, items }
    delete room.label
    const key = items
      .map((o) => [o.type, Math.round(o.x * 100), Math.round(o.y * 100), Math.round(o.angle)])
      .join('/')
    if (proposals.has(key)) continue
    const access = accessStudy(room, width)
    const free = access.area,
      cost = price * items.length
    const score =
      free / area(room.points) + items.length * 0.085 - Math.max(0, access.islands - 1) * 0.22
    proposals.set(key, { room, floor: put(floor, room), score, free, cost })
  }
  if (!proposals.size) throw Error('No layout fits this room and its doorways. Try another room type.')
  return [...proposals.values()].sort((a, b) => b.score - a.score).slice(0, 4)
}

const corpus = {
  empty: 'clear remove empty furniture furnishings unfurnish strip clear remove empty furniture',
  furnish: 'furnish arrange decorate redesign furniture layout design arrange style furnish',
  finish: 'flooring finish material change surface flooring replace ' + Object.keys(finishes).join(' '),
  height: 'ceiling height raise lower ceiling height overhead',
  opening: 'window door passage opening insert add place put create window door',
  offset: 'move extend expand shrink shift grow push pull wall partition outward inward widen reduce',
}
const tokens = (text) => text.toLowerCase().match(/[a-z]+/g) ?? []
const vocabulary = new Set(tokens(Object.values(corpus).join(' ')))
const model = Object.entries(corpus).map(([label, examples]) => {
  const words = tokens(examples)
  const counts = new Map()
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1)
  return { label, counts, total: words.length + vocabulary.size }
})

function classify(text) {
  if (text.length > 240 || /\b(no|not|never|except|don't|and|or|but|without)\b/i.test(text))
    throw Error('Use one positive instruction at a time.')
  const words = tokens(text).filter((v) => vocabulary.has(v))
  const scores = model
    .map((m) => ({
      label: m.label,
      value: words.reduce((sum, w) => sum + Math.log(((m.counts.get(w) ?? 0) + 1) / m.total), 0),
    }))
    .sort((a, b) => b.value - a.value)
  if (!words.length || scores[0].value - scores[1].value < 0.25)
    throw Error('Try a single supported action, such as “Set ceiling height to 2.8 m”.')
  return scores[0].label
}

export function interpret(input, floor, r, budget = 3000, price = 300) {
  const text = input.trim().toLowerCase()
  const label = classify(text)
  const edge = Number(text.match(/\b(?:wall|partition)\s*#?(\d+)\b/)?.[1]) - 1
  const wall = edges(r.points)[edge]
  const measure = text.match(/(-?\d+(?:[.,]\d+)?)\s*(cm|mm|metres?|meters?|m|feet|ft|inches|in)\b/)
  const metres = measure
    ? Number(measure[1].replace(',', '.')) *
      ({ cm: 0.01, mm: 0.001, ft: 0.3048, feet: 0.3048, in: 0.0254, inches: 0.0254 }[measure[2]] ?? 1)
    : null
  let next, name
  if (
    label === 'empty' &&
    /\b(clear|empty|remove|unfurnish|strip)\b/.test(text) &&
    !/\b(wall|door|window|ceiling)\b/.test(text)
  ) {
    next = emptyRoom(r)
    name = 'Clear movable furniture'
  } else if (label === 'finish') {
    const finish = tokens(text).find((k) => Object.hasOwn(finishes, k))
    if (!finish) throw Error('Name one finish. Try oak, ash, walnut, stone, slate or linen.')
    next = { ...r, finish }
    name = finishes[finish].name + ' flooring'
  } else if (label === 'height') {
    if (!(metres >= 1.2 && metres <= 30)) throw Error('Enter a height between 1.2 and 30 m with units.')
    next = { ...r, height: metres }
    name = 'Set ceiling height to ' + metres.toFixed(2) + ' m'
  } else if (label === 'opening' && wall && !/\b(remove|delete|move|close)\b/.test(text)) {
    const type = tokens(text).find((w) => ['window', 'door', 'passage'].includes(w))
    if (!type) throw Error('Name an opening type.')
    const o = placeOpening({ edge, len: dist(...wall), t: 0.5 }, type)
    if (measure) o.width = metres
    next = { ...r, openings: [...r.openings, o] }
    name = 'Add ' + type + ' to wall ' + (edge + 1)
  } else if (label === 'offset' && wall) {
    if (!metres || Math.abs(metres) > 5) throw Error('Specify a wall offset up to 5 m with units.')
    const offset = /\b(inward|inwards|shrink|reduce)\b/.test(text) ? -Math.abs(metres) : metres
    const { rooms, error } = moveWall(wallGroup(floor.rooms, r.id, edge), offset)
    if (error) throw Error(error)
    return {
      name:
        'Move wall ' +
        (edge + 1) +
        ' ' +
        Math.abs(offset).toFixed(2) +
        ' m ' +
        (offset > 0 ? 'outward' : 'inward'),
      floor: { ...floor, rooms },
    }
  } else if (label === 'furnish') {
    const choice = optionsFor(floor, r, budget, price)[0]
    return { ...choice, name: 'Replace movable furniture with ' + choice.room.items.length + ' pieces' }
  } else throw Error('Choose a wall number or try one of the examples.')
  const issue = roomError(next, floor.rooms)
  if (issue) throw Error(issue)
  return { name, floor: put(floor, next) }
}
