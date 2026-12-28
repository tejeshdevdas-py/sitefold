import { isStationaryFixture } from './proposals.js'

export function clearPlanFurniture(floors, { scope, floorId, roomId }) {
  const types = new Map()
  let removed = 0
  let rooms = 0
  const after = floors.map((floor) => {
    if (scope !== 'project' && floor.id !== floorId) return floor
    let updated = false
    const expanded = scope === 'project' || scope === 'floor'
    const nextRooms = floor.rooms.map((room) => {
      if (!expanded && (scope !== 'room' || room.id !== roomId)) return room
      const items = room.items.filter((item) => {
        if (isStationaryFixture(item)) return true
        types.set(item.type, (types.get(item.type) ?? 0) + 1)
        removed++
        return false
      })
      if (items.length === room.items.length) return room
      updated = true
      rooms++
      return { ...room, items }
    })
    return updated ? { ...floor, rooms: nextRooms } : floor
  })
  return { floors: removed ? after : floors, removed, rooms, types }
}
