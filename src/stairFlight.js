import { kit } from './furniture.js'

// The measured box fixes the run and width. Riser count and joinery are
// illustrative. Use the actual storey height so the last tread is flush.
export function stairFlight({ x, y, w, d, angle }, height) {
  const batch = kit()
  const { box } = batch.local(x, y, angle)
  const n = Math.min(96, Math.max(2, Math.round(height / 0.175)))
  const rise = height / n
  const run = w / n
  const tread = Math.min(0.038, rise * 0.28)
  const inset = Math.min(0.055, d * 0.1)
  const post = Math.min(0.036, inset * 0.75)
  const rail = Math.min(0.86, height * 0.42)
  const slope = Math.atan2(rise, run)
  const span = Math.hypot(w - run, height - rise)
  for (let i = 0; i < n; i++) {
    const u = -w / 2 + (i + 0.5) * run
    const h = (i + 1) * rise
    box(
      '#e1d7c6',
      Math.min(0.025, run),
      rise - tread,
      d - inset,
      u - run * 0.38,
      h - (rise + tread) / 2,
      0,
    )
    box(i % 2 ? '#c5905d' : '#cda06f', run, tread, d, u, h - tread / 2, 0)
    if (i % 3 === 0 || i === n - 1) {
      for (const side of [-1, 1])
        box('#344b4d', post, rail, post, u, h + rail / 2, side * (d / 2 - inset))
    }
  }
  for (const side of [-1, 1]) {
    const z = side * (d / 2 - inset)
    const mid = (height + rise) / 2
    box('#674e39', span, rise * 0.6, inset, 0, mid - rise * 0.65, z, 0, 0, 0, slope)
    box('#33484a', span, 1.4 * post, 1.5 * post, 0, mid + rail, z, 0, 0, 0, slope)
  }
  const mesh = batch.finish()
  mesh.name = 'Stair flight'
  return mesh
}
