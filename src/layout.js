import { bounds, center, commonLength, dist, edges, inside, openingLine, pt } from './geometry.js'
import { furniture, item } from './model.js'

const layouts = {
  living: ['sofa', 'table', 'tv', 'chair', 'plant'],
  kitchen: ['counter', 'fridge', 'sink', 'stove', 'dining'],
  bedroom: ['bed', 'nightstand', 'wardrobe', 'plant'],
  bathroom: ['bath', 'toilet', 'sink'],
  office: ['desk', 'chair', 'wardrobe', 'plant'],
  dining: ['dining', 'counter', 'plant'],
  laundry: ['sink', 'counter'],
  balcony: ['chair', 'plant'],
}

// All inferred walls are orthogonal in the scan's own frame. Keep that
// frame for collision tests even if the paper was rotated in the photo.
function arrange(room, cuts, variant) {
  const list = layouts[room.kind]
  if (!list || room.items.length) return room
  const [a, b] = room.points
  const radians = Math.atan2(b.y - a.y, b.x - a.x)
  const c = Math.cos(radians),
    s = Math.sin(radians)
  const local = (p) => pt(c * p.x + s * p.y, -s * p.x + c * p.y)
  const world = (p) => pt(c * p.x - s * p.y, s * p.x + c * p.y)
  const points = room.points.map(local),
    walls = edges(points)
  const mid = center(points),
    reserved = [],
    items = []
  const intersects = (a, b, pad) =>
    a.x < b.r + pad && a.r > b.x - pad && a.y < b.b + pad && a.b > b.y - pad
  const lines = walls.map((w) => bounds(w))
  for (const cut of cuts) {
    const line = cut.points.map(local)
    if (!walls.some((edge) => commonLength(edge, line) > 0.001)) continue
    const box = bounds(line)
    const gap = cut.type === 'window' ? 0.2 : Math.min(1.35, cut.width) + 0.08
    const dx = box.w < 0.001 ? gap : 0.12,
      dy = box.d < 0.001 ? gap : 0.12
    reserved.push({ x: box.x - dx, r: box.r + dx, y: box.y - dy, b: box.b + dy })
  }
  function fits(p, w, d, angle) {
    const x = (angle % 180 ? d : w) / 2,
      y = (angle % 180 ? w : d) / 2
    const box = { x: p.x - x, r: p.x + x, y: p.y - y, b: p.y + y }
    // An interior centre and zero intersecting edges cover concave rooms,
    // where testing the centre or even all four corners alone can fail.
    if (
      !inside(p, points) ||
      lines.some((line) => intersects(box, line, 0.065)) ||
      reserved.some((o) => intersects(box, o, 0.09))
    )
      return
    return box
  }
  let primary
  for (const type of list) {
    const [, w, d] = furniture[type]
    let best
    function tryPlace(p, angle, score) {
      if (best && score <= best.score) return
      const box = fits(p, w, d, angle)
      if (box) best = { p, angle, score, box }
    }
    if (type === 'dining') {
      tryPlace(mid, 0, 100)
      tryPlace(mid, 90, 99)
    }
    const pair = { table: 'sofa', nightstand: 'bed', chair: 'desk' }[type]
    if (pair) {
      if (primary?.type !== pair && type !== 'chair') continue
      if (primary?.type === pair) {
        const { p, angle } = primary
        const theta = (angle * Math.PI) / 180
        for (const sign of [-1, 1]) {
          const along = pair === 'bed' ? sign * (furniture.bed[1] / 2 + w / 2 + 0.12) : 0
          const inward =
            pair === 'bed' ? -(furniture.bed[2] - d) / 2 : (furniture[pair][2] + d) / 2 + 0.35
          tryPlace(
            pt(
              p.x + along * Math.cos(theta) - inward * Math.sin(theta),
              p.y + along * Math.sin(theta) + inward * Math.cos(theta),
            ),
            angle + (pair === 'desk' ? 180 : 0),
            100,
          )
        }
        if (!best) continue
      }
    }
    if (!best)
      for (const [a, b] of walls) {
        const len = dist(a, b)
        if (len < w + 0.22) continue
        const dx = (b.x - a.x) / len,
          dy = (b.y - a.y) / len
        const angle = Math.round((Math.atan2(dy, dx) * 2) / Math.PI) * 90
        for (const f of [0.5, 0.2, 0.8, 0, 1, 0.35, 0.65]) {
          const along = w / 2 + 0.11 + f * (len - w - 0.22)
          const inset = d / 2 + (type === 'dining' ? 0.55 : 0.12)
          const p = pt(a.x + dx * along - dy * inset, a.y + dy * along + dx * inset)
          const corner = type === 'plant' || type === 'chair' || type === 'fridge'
          let score = (corner ? 1 : -1) * Math.abs(f - 0.5) * 5 + Math.min(8, len) * 0.15
          if (type === 'tv' && primary?.type === 'sofa') {
            if ((angle - primary.angle) % 180 || primary.angle === angle) continue
            score -= angle % 180 ? Math.abs(p.y - primary.p.y) : Math.abs(p.x - primary.p.x)
          }
          if (type === 'dining') score -= dist(mid, p)
          else score += Math.min(2, dist(mid, p))
          if (variant) {
            const facing = (variant - 1) % 4
            if ((angle + 360) % 360 === facing * 90) score += 12
            score += (variant > 4 ? f : 1 - f) * 3
          }
          tryPlace(p, angle, score)
        }
      }
    if (!best) continue
    primary ??= { ...best, type }
    reserved.push(best.box)
    const pos = world(best.p)
    items.push(item(type, pos.x, pos.y, (best.angle + (radians * 180) / Math.PI + 720) % 360))
  }
  // Prefer a clear label near the centre, especially when a dining table
  // occupies the centre of the room.
  const box = bounds(points)
  let label = mid,
    closest = Infinity
  if (!fits(mid, 1.3, 0.7, 0)) {
    for (let i = 1; i < 12; i++)
      for (let j = 1; j < 12; j++) {
        const p = pt(box.x + (i * box.w) / 12, box.y + (j * box.d) / 12)
        if (dist(mid, p) < closest && fits(p, 1.3, 0.7, 0)) {
          label = p
          closest = dist(mid, p)
        }
      }
  }
  return { ...room, items, label: world(label) }
}

export function furnishRooms(rooms, variant = 0, targetId = null) {
  const cuts = rooms.flatMap((r) =>
    r.openings.map((o) => ({ type: o.type, width: o.width, points: openingLine(r, o) })),
  )
  return rooms.map((r) => (targetId && targetId !== r.id ? r : arrange(r, cuts, variant)))
}
