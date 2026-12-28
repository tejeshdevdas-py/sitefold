import { types } from './model.js'

export const MAX_QUESTION = 720
export const normalize = (value) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const phrase = (name) => new RegExp('(?:^|\\s)(' + escape(name) + ')(?=\\s|$)', 'g')
export const has = (text, name) => !!name && phrase(name).test(text)
export const labelOf = (entry) =>
  entry.type === 'room' ? entry.name + ' · ' + entry.floor.name : entry.name
export const ref = ({ type, id }) => ({ type, id })

export function projectIndex(project, floor, room) {
  const floors = project.floors.map((item) => ({
    type: 'floor',
    id: item.id,
    name: item.name || 'Unnamed floor',
    floor: item,
  }))
  const rooms = floors.flatMap(({ floor: item }) =>
    item.rooms.map((r) => ({
      type: 'room',
      id: r.id,
      name: r.name || 'Unnamed room',
      room: r,
      floor: item,
    })),
  )
  const all = { type: 'project', id: 'all', name: project.name || 'Entire project' }
  const byId = new Map([...floors, ...rooms].map((e) => [e.id, e]))
  const activeFloor = byId.get(floor?.id) ?? floors[0]
  const activeRoom = byId.get(room?.id)
  return { all, floors, rooms, byId, activeFloor, activeRoom }
}

function namedMatches(text, entries) {
  const byName = new Map()
  for (const { name, entry } of entries) {
    if (!name) continue
    const list = byName.get(name) ?? []
    if (!list.some(({ id }) => entry.id === id)) list.push(entry)
    byName.set(name, list)
  }
  const matches = []
  for (const [name, group] of byName) {
    for (const match of text.matchAll(phrase(name))) {
      const start = match.index + match[0].length - name.length
      matches.push({ start, end: start + name.length, group })
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end)
  return matches.filter(
    (m, i) => !matches.slice(0, i).some((n) => n.start <= m.start && n.end >= m.end),
  )
}

const floorAliases = {
  ground: 'ground',
  downstairs: 'ground',
  upper: 'upper',
  upstairs: 'upper',
  basement: 'basement',
  'level one': 'level 1',
  'level two': 'level 2',
}
const roomKinds = {
  living: ['living room', 'living rooms', 'lounges'],
  kitchen: ['kitchen', 'kitchens'],
  bedroom: ['bedroom', 'bedrooms', 'beds'],
  bathroom: ['bathroom', 'bathrooms', 'baths', 'restroom', 'restrooms'],
  office: ['office', 'offices', 'studies'],
  hall: ['hall', 'halls', 'hallways'],
  dining: ['dining room', 'dining rooms'],
  laundry: ['laundry', 'laundries'],
  balcony: ['balcony', 'balconies'],
}
const projectWords =
  /\b(entire|whole|across the) (project|house|home|property|building)\b|\b(all (the )?(floors|levels|storeys|stories|rooms)|project wide|in (the|this) (project|house|home|building))\b/

export function identify(text, index, expandKinds = false) {
  const aliases = [...index.rooms, ...index.floors].map((entry) => ({
    name: normalize(entry.name),
    entry,
  }))
  for (const [alias, cue] of Object.entries(floorAliases)) {
    for (const entry of index.floors.filter((e) => has(normalize(e.name), cue)))
      aliases.push({ name: alias, entry })
  }
  const exact = namedMatches(text, aliases)
  const floorMatches = exact.filter(({ group }) => group.some((e) => e.type === 'floor'))
  const mentionedFloors = floorMatches.flatMap(({ group }) => group.filter((e) => e.type === 'floor'))
  const roomMatches = exact.filter(({ group }) => group.some((e) => e.type === 'room'))
  const hadRoomName = roomMatches.length > 0
  for (const [kind, words] of Object.entries(roomKinds)) {
    if (!words.some((word) => has(text, word))) continue
    const word = words.find((word) => has(text, word))
    const plural = words.indexOf(word) > 0 || expandKinds
    if (!plural && hadRoomName) continue
    const matches = index.rooms.filter((e) => e.room.kind === kind)
    if (!matches.length) continue
    const match = [...text.matchAll(phrase(word))][0]
    const start = match.index + match[0].length - word.length
    const end = start + word.length
    if (plural) roomMatches.push(...matches.map((e) => ({ start, end, group: [e] })))
    else roomMatches.push({ start, end, group: matches })
  }
  const groups = roomMatches.length
    ? roomMatches
        .sort((a, b) => a.start - b.start)
        .map(({ group, start, end }) => {
          const rooms = group.filter((e) => e.type === 'room')
          const adjacent = floorMatches
            .filter(
              (m) =>
                (m.start > end && /^(?:in|on|of|at|the|\s)*$/.test(text.slice(end, m.start).trim())) ||
                (m.end < start && /^(?:the|\s)*$/.test(text.slice(m.end, start).trim())),
            )
            .flatMap((m) => m.group.filter((e) => e.type === 'floor'))
          const floorFilter = adjacent.length ? adjacent : mentionedFloors
          return floorFilter.length
            ? rooms.filter((e) => floorFilter.some((f) => f.id === e.floor.id))
            : rooms
        })
    : exact.map(({ group }) => group.filter((e) => e.type === 'floor')).filter((group) => group.length)
  const words = [...exact]
    .reverse()
    .reduce(
      (out, { start, end }) => out.slice(0, start) + ' '.repeat(end - start) + out.slice(end),
      text,
    )
    .replace(/\s+/g, ' ')
    .trim()
  return {
    groups: groups.filter((group) => group.length),
    words,
    project: projectWords.test(text) || has(text, normalize(index.all.name)),
    badCombination: groups.length > 0 && groups.every((group) => !group.length),
  }
}

export function resolveRefs(index, refs) {
  return (refs ?? []).flatMap(({ type, id }) => {
    if (type === 'project') return [index.all]
    const entry = index.byId.get(id)
    return entry?.type === type ? [entry] : []
  })
}

export function scopeRooms(entries, index) {
  const ids = new Set(
    entries.flatMap((e) =>
      e.type === 'project'
        ? index.rooms.map((r) => r.id)
        : e.type === 'floor'
          ? e.floor.rooms.map((r) => r.id)
          : [e.id],
    ),
  )
  return index.rooms.filter(({ id }) => ids.has(id))
}

export function scopeLabel(entries) {
  if (entries.length > 3) {
    const noun = entries.every((e) => e.type === 'floor') ? 'floors' : 'rooms'
    return entries.length + ' ' + noun
  }
  return entries.map(labelOf).join(' + ')
}

export const unique = (entries) => [
  ...new Map(entries.map((entry) => [entry.type + ':' + entry.id, entry])).values(),
]

export const roomKind = (room) => types[room.kind]?.[0] ?? 'Room'
