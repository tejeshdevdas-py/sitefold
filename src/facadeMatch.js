import { openingLine, dist, clamp } from './geometry.js'
import { sides, exteriorFrame, sideAspect } from './exterior.js'

// Project apertures on the outer perimeter into normalized image coordinates.
export function facadeTargets(floors, angle) {
  const frame = exteriorFrame(floors, angle)
  const result = Object.fromEntries(sides.map((s) => [s, []]))
  const a = (Math.PI * angle) / 180,
    c = Math.cos(a),
    s = Math.sin(a)
  const project = (p) => {
    const x = p.x * c + p.y * s - frame.x,
      y = p.y * c - p.x * s - frame.y
    return [
      [x / frame.w, frame.d - y],
      [1 - y / frame.d, frame.w - x],
      [1 - x / frame.w, y],
      [y / frame.d, x],
    ]
  }
  let level = 0
  for (const floor of floors) {
    for (const room of floor.rooms)
      for (const opening of room.openings) {
        const isWindow = opening.type === 'window'
        const [a, b] = openingLine(room, opening).map(project)
        for (const [i, side] of sides.entries()) {
          if (Math.max(Math.abs(a[i][1]), Math.abs(b[i][1])) > 0.14) continue
          const x = Math.min(a[i][0], b[i][0]),
            w = Math.abs(a[i][0] - b[i][0])
          if (w < 0.005) continue
          const y = 1 - (level + Math.min(room.height, isWindow ? 2.04 : 2.1)) / frame.height
          const h = 1 - (level + (isWindow ? 0.84 : 0)) / frame.height - y
          if (h > 0) result[side].push({ x, y, w, h, door: !isWindow })
        }
      }
    level += floor.rise || Math.max(0, ...floor.rooms.map((r) => r.height)) || 2.7
  }
  return result
}

// Probe both jambs and the header near each projected opening, allowing
// for the difference between the measured opening and the outer casing.
function openingEvidence({ width, height, data }, targets) {
  if (!targets.length) return 0.18
  const color = (x, y, k) =>
    data[
      4 *
        (clamp(Math.round(y * height), 0, height - 1) * width +
          clamp(Math.round(x * width), 0, width - 1)) +
        k
    ]
  function line(x, y, w, h) {
    let best = 0
    for (let offset = -3; offset <= 3; offset++) {
      let edge = 0
      for (let j = 0; j < 8; j++) {
        const t = (j + 0.5) / 8
        const dx = h ? 0.011 : 0,
          dy = w ? 0.016 : 0
        const u = x + w * t + offset * dx,
          v = y + h * t + offset * dy
        let sum = 0
        for (let k = 0; k < 3; k++) sum += Math.abs(color(u + dx, v + dy, k) - color(u - dx, v - dy, k))
        edge += Math.min(1, sum / 260)
      }
      best = Math.max(best, edge / 8)
    }
    return best
  }
  let sum = 0,
    mass = 0
  for (const { x, y, w, h, door } of targets.slice(0, 80)) {
    const weight = door ? 2 : 1
    sum += (weight * (line(x, y, 0, h) + line(x + w, y, 0, h) + line(x, y, w, 0))) / 3
    mass += weight
  }
  return sum / mass
}

function dimensions(photo) {
  const [a, b, c, d] = photo.quad.map((p) => ({ x: p.x * photo.width, y: p.y * photo.height }))
  return (dist(a, b) + dist(c, d)) / (dist(a, d) + dist(b, c))
}

export function assignElevations(photos, floors, angle, available = sides) {
  if (photos.length > available.length || !photos.length)
    throw Error('Choose a photo for each available side.')
  const frame = exteriorFrame(floors, angle)
  const targets = facadeTargets(floors, angle)
  const bins = photos.map((p, i) => {
    const hint = p.name
      ?.toLowerCase()
      .split(/[^a-z]+/)
      .find((word) => sides.includes(word) || word === 'rear')
    return Object.fromEntries(
      available.map((side, j) => {
        const mismatch = Math.abs(Math.log(dimensions(p) / sideAspect(frame, side)))
        const edges = p.preview ? openingEvidence(p.preview, targets[side]) : 0
        const named = side === (hint === 'rear' ? 'back' : hint)
        return [
          side,
          (named ? 20 : 0) + edges * 2.5 - Math.min(1.5, mismatch) * 1.8 + (i === j ? 0.04 : 0),
        ]
      }),
    )
  })
  const options = []
  function place(chosen, total) {
    if (chosen.length === photos.length) {
      options.push({ chosen, total })
      return
    }
    for (const side of available)
      if (!chosen.includes(side)) place([...chosen, side], total + bins[chosen.length][side])
  }
  place([], 0)
  options.sort((a, b) => b.total - a.total)
  return options[0].chosen.map((side, i) => ({
    side,
    uncertain: options.some((v) => v.chosen[i] !== side && options[0].total - v.total < 0.24),
  }))
}
