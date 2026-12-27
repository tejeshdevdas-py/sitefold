import { stairExample } from './stairExample.js'
import { alignStoreys } from './stairAlignment.js'
import { bounds } from './geometry.js'

// A synthetic interior. Roof shape, rise, wall position in each image and
// textures must come through the same analysis as imported photographs.
export function alderHouse() {
  const sample = stairExample()
  const { floors } = alignStoreys(sample.floors.slice(0, 2))
  for (const [i, f] of floors.entries()) {
    for (const [j, r] of f.rooms.entries()) {
      const x = (v) =>
        v < 4.2 ? (v * 4.8) / 4.2 : v < 7 ? 4.8 + ((v - 4.2) * 3.2) / 2.8 : 8 + ((v - 7) * 4.8) / 3.8
      for (const a of [...r.points, ...r.items, ...(r.label ? [r.label] : [])]) a.x = x(a.x)
      r.height = 2.8
      if (j === 4) {
        if (i) r.items = r.items.filter((a) => a.stairRole === 'down')
        r.openings[1].width = i ? 1.52 : 1.26
      } else {
        const right = j >= 2,
          front = j % 2 === 1
        const b = bounds(r.points)
        const t = ((right ? 10.18 : 2.62) - b.x) / b.w
        r.openings[0].t = front ? 1 - t : t
        r.openings[0].width = front && !i ? 2.66 : 1.53
        r.openings[1].t = right === front ? 0.445 : 0.555
        r.openings[1].width = 1.46
      }
    }
  }
  return { ...sample, name: 'Alder House', floors }
}
