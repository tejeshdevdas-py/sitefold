import { SPLAT_STRIDE } from './twinData.js'

// Estimate the building silhouette from the original mesh samples. It stays
// fixed throughout training, including after a checkpoint or cache eviction.
// Background scenery has no corresponding surface in a cropped reconstruction.
export function maskExterior({ width, height, rgba, pose: p }, seed) {
  const count = width * height
  const hits = new Uint8Array(count)
  const edge = Math.max(width, height)
  const maxRadius = Math.ceil(edge / 50)
  for (let i = 0; i < seed.length; i += SPLAT_STRIDE) {
    const x = seed[i] - p[4],
      y = seed[i + 1] - p[5],
      z = seed[i + 2] - p[6]
    const depth = p[13] * x + p[14] * y + p[15] * z
    if (depth <= 0) continue
    const u = (p[0] * (p[7] * x + p[8] * y + p[9] * z)) / depth + p[2]
    const v = (p[1] * (p[10] * x + p[11] * y + p[12] * z)) / depth + p[3]
    // A native seed samples about one patch of side sigma / 0.68.
    // Bound the footprint of near-camera points and isolated outliers.
    const sigma = (Math.max(p[0], p[1]) * seed[i + 4]) / depth
    const radius = Math.max(1, Math.min(maxRadius, 1.3 * sigma))
    if (u + radius < 0 || u - radius >= width) continue
    const end = Math.min(height - 1, Math.floor(v + radius))
    for (let row = Math.max(0, Math.ceil(v - radius)); row <= end; row++) {
      const dx = Math.sqrt(Math.max(0, radius * radius - (row - v) ** 2))
      const start = Math.max(0, Math.ceil(u - dx))
      const stop = Math.min(width, Math.floor(u + dx) + 1)
      if (stop > start) hits.fill(1, row * width + start, row * width + stop)
    }
  }

  // A local density test closes small sampling gaps, rejects sparse points
  // outside the silhouette and feathers the boundary at the working resolution.
  const stride = width + 1
  const sum = new Uint32Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let line = 0
    for (let x = 0; x < width; x++) {
      line += hits[y * width + x]
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + line
    }
  }
  const r = Math.ceil(edge / 90)
  let visible = 0
  for (let y = 0; y < height; y++) {
    const a = Math.max(0, y - r),
      b = Math.min(height, y + r + 1)
    for (let x = 0; x < width; x++) {
      const l = Math.max(0, x - r),
        h = Math.min(width, x + r + 1)
      const n = sum[b * stride + h] - sum[b * stride + l] - sum[a * stride + h] + sum[a * stride + l]
      const coverage = n / ((h - l) * (b - a))
      const alpha = Math.min(1, Math.max(0, (coverage - 0.42) / 0.28))
      visible += alpha
      if (alpha === 1) continue
      const j = 4 * (y * width + x)
      // Match the fixed background of the Gaussian renderer. Keep an opaque
      // target here so extraneous splats beyond the building are penalized.
      rgba[j] = Math.round(14 + (rgba[j] - 14) * alpha)
      rgba[j + 1] = Math.round(21 + (rgba[j + 1] - 21) * alpha)
      rgba[j + 2] = Math.round(22 + (rgba[j + 2] - 22) * alpha)
    }
  }
  if (visible < 1)
    throw Error('The reconstructed exterior is outside a camera view. Check the alignment.')
}
