import { createKernel, stride, maxEdge, maxSplats } from './splatKernel.js'
import { cloudBounds, SPLAT_STRIDE } from './twinData.js'

export const presets = {
  compact: { name: 'Compact', edge: 192, initial: 4500, limit: 8000, steps: 180 },
  standard: { name: 'Balanced', edge: 352, initial: 12000, limit: 22000, steps: 500 },
  detail: { name: 'Detail', edge: 640, initial: 32000, limit: 60000, steps: 1400 },
}
export function cameraValid(p) {
  if (
    !Array.isArray(p) ||
    p.length !== 16 ||
    !p.every((x) => Number.isFinite(x) && Math.abs(x) < 1e7) ||
    p[0] <= 0 ||
    p[1] <= 0
  )
    return false
  const dot = (i, j) => p[i] * p[j] + p[i + 1] * p[j + 1] + p[i + 2] * p[j + 2]
  for (let i = 7; i <= 13; i += 3)
    for (let j = i; j <= 13; j += 3) if (Math.abs(dot(i, j) - (i === j ? 1 : 0)) > 0.002) return false
  return (
    (p[7] * p[11] - p[8] * p[10]) * p[15] +
      (p[8] * p[12] - p[9] * p[11]) * p[13] +
      (p[9] * p[10] - p[7] * p[12]) * p[14] >
    0.995
  )
}

export function fittedCamera(view, width, height, transforms = []) {
  const { pose } = view
  if (
    !cameraValid(pose) ||
    ![view.width, view.height, width, height].every((x) => Number.isInteger(x) && x > 0 && x <= 16384)
  )
    throw Error('Invalid camera calibration.')
  const p = pose.slice()
  for (let i = 0; i < 2; i++) {
    const scale = i === 0 ? width / view.width : height / view.height
    p[i] *= scale
    p[i + 2] = (p[i + 2] + 0.5) * scale - 0.5
  }
  for (const a of transforms) {
    const src = p.slice()
    const scale = Math.hypot(a[0], a[1], a[2])
    if (!(scale > 0)) throw Error('Invalid camera scale.')
    for (let i = 0; i < 3; i++) {
      const dot = (j) => a[4 * i] * src[j] + a[4 * i + 1] * src[j + 1] + a[4 * i + 2] * src[j + 2]
      p[4 + i] = dot(4) + a[4 * i + 3]
      for (let j = 7; j < 16; j += 3) p[j + i] = dot(j) / scale
    }
  }
  if (!cameraValid(p)) throw Error('The saved alignment is not a calibrated camera transform.')
  return p
}

function initialize(seed, params) {
  for (let j = 0, i = 0; j < seed.length; j += SPLAT_STRIDE, i += stride) {
    const rgb = seed[j + 11]
    params.set(seed.subarray(j, j + 3), i)
    params[i + 3] = 0.6
    for (let k = 0; k < 3; k++) {
      params[i + 4 + k] = Math.log(seed[j + 4 + k])
      params[i + 11 + k] = 0.05 + (0.9 * ((rgb >>> (16 - 8 * k)) & 255)) / 255
    }
    params.set(seed.subarray(j + 7, j + 11), i + 7)
  }
}
function checkRows(p, n) {
  for (let i = 0; i < n * stride; i += stride) {
    for (let j = 0; j < stride; j++)
      if (!Number.isFinite(p[i + j]) || Math.abs(p[i + j]) > (j < 3 ? 1e6 : 40))
        throw Error('Invalid saved Gaussian parameters.')
    if (Math.hypot(...p.subarray(i + 7, i + 11)) < 0.5 || Math.abs(p[i + 3]) > 10)
      throw Error('Invalid orientation or opacity.')
  }
}

export function trainedCloud(params, n, registered = false) {
  checkRows(params, n)
  const data = new Float32Array(n * 12),
    sh = new Float32Array(n * 9)
  for (let c = 0; c < n; c++) {
    const i = c * stride,
      j = c * 12
    data.set(params.subarray(i, i + 11), j)
    data[j + 3] = 1 / (1 + Math.exp(-data[j + 3]))
    for (let k = 4; k <= 6; k++) data[j + k] = Math.exp(data[j + k])
    let rgb = 0
    for (let k = 11; k <= 13; k++)
      rgb = (rgb << 8) + Math.round(Math.max(0, Math.min(1, params[i + k])) * 255)
    data[j + 11] = rgb
    sh.set(params.subarray(i + 14, i + 23), c * 9)
  }
  return {
    data,
    sh,
    kind: 'trained',
    name: 'Trained on this device',
    registered,
    bounds: cloudBounds(data),
  }
}

// Split high-error ellipsoids along their longest world-space axis. Reduce
// opacity on both children so an overlapping pair keeps its peak coverage.
export function refine(kernel, scores, n) {
  const { params: p, first, second, capacity } = kernel
  const move = (to, from) => {
    for (const a of [p, first, second]) a.copyWithin(to * stride, from * stride, (from + 1) * stride)
    scores[to] = scores[from]
  }
  let kept = 0
  for (let i = 0; i < n; i++) {
    if (p[i * stride + 3] < -4 && n > 32) continue
    if (kept !== i) move(kept, i)
    kept++
  }
  if (!kept) throw Error('No visible Gaussians remain. Check the camera poses.')
  const ranked = Array.from({ length: kept }, (_, i) => i)
    .filter((i) => scores[i] > 1e-10)
    .sort((a, b) => scores[b] - scores[a])
  const splits = Math.min(capacity - kept, ranked.length, Math.ceil(kept * 0.12))
  for (let i = 0; i < splits; i++) {
    const a = ranked[i] * stride,
      b = (kept + i) * stride
    let axis = 0
    for (let k = 1; k < 3; k++) if (p[a + 4 + k] > p[a + 4 + axis]) axis = k
    const radius = Math.exp(p[a + 4 + axis])
    const q = p.subarray(a + 8, a + 11),
      w = p[a + 7]
    const vector = [0, 0, 0]
    vector[axis] = 1
    const cross = (v, j) => q[(j + 1) % 3] * v[(j + 2) % 3] - q[(j + 2) % 3] * v[(j + 1) % 3]
    const u = vector.map((v, k) => cross(vector, k) + w * v)
    p[a + 4 + axis] -= Math.log(1.42)
    p[a + 3] = Math.log(Math.sqrt(1 + Math.exp(p[a + 3])) - 1)
    p.copyWithin(b, a, a + stride)
    for (let k = 0; k < 3; k++) {
      const offset = radius * 0.54 * (vector[k] + 2 * cross(u, k))
      p[a + k] -= offset
      p[b + k] += offset
    }
    for (const buffer of [first, second]) {
      buffer.fill(0, a, a + stride)
      buffer.fill(0, b, b + stride)
    }
  }
  scores.fill(0)
  return { count: kept + splits, splits, pruned: n - kept }
}

export async function optimizer(wasm, { seed, limit, edge, checkpoint, frames, steps }) {
  if (
    !(seed instanceof Float32Array) ||
    !seed.length ||
    seed.length % 12 ||
    seed.length / 12 > limit ||
    limit > maxSplats ||
    edge > maxEdge ||
    !Number.isInteger(edge) ||
    !Number.isInteger(frames) ||
    frames < 3 ||
    frames > 400 ||
    !Number.isInteger(steps) ||
    steps < 1 ||
    steps > 20000
  )
    throw Error('Invalid scene or training budget.')
  const radius = cloudBounds(seed).radius
  if (!Number.isFinite(radius) || radius < 0.0001 || radius > 1e5) throw Error('Invalid scene extent.')
  const k = await createKernel(wasm, limit, edge * edge)
  const scores = new Float64Array(limit)
  const state = { count: seed.length / 12, step: 0, splits: 0, pruned: 0 }
  if (checkpoint) {
    const { count, step, splits, pruned } = checkpoint
    if (
      ![count, step, splits, pruned].every((x) => Number.isInteger(x) && x >= 0) ||
      count < 1 ||
      count > limit ||
      step > 20000
    )
      throw Error('Invalid training checkpoint.')
    Object.assign(state, { count, step, splits, pruned })
    for (const [key, dest] of Object.entries({
      params: k.params,
      first: k.first,
      second: k.second,
      scores,
    })) {
      const src = checkpoint[key]
      if (
        !(src instanceof Float64Array) ||
        src.length !== count * (key === 'scores' ? 1 : stride) ||
        !src.every(Number.isFinite)
      )
        throw Error('Damaged training checkpoint.')
      dest.set(src)
    }
  } else initialize(seed, k.params)
  checkRows(k.params, state.count)
  const last = Math.max(1, Math.floor(frames * 0.15))
  const trainCount = frames - last
  const save = () => {
    const end = state.count * stride
    return {
      ...state,
      params: k.params.slice(0, end),
      first: k.first.slice(0, end),
      second: k.second.slice(0, end),
      scores: scores.slice(0, state.count),
    }
  }
  const cycle = Math.max(15, Math.min(90, trainCount * 2))
  function update(frame) {
    const loss = k.frame(state.count, frame, true)
    for (let i = 0; i < state.count; i++) {
      const j = i * stride
      const x = k.gradient[j],
        y = k.gradient[j + 1],
        z = k.gradient[j + 2]
      scores[i] +=
        Math.sqrt(x * x + y * y + z * z) *
        Math.exp(Math.max(k.params[j + 4], k.params[j + 5], k.params[j + 6]))
    }
    state.step++
    k.step(state.count, state.step, radius, Math.max(0.15, 1 - (0.85 * state.step) / steps))
    if (state.step % cycle === 0 && state.step < steps * 0.75) {
      const changed = refine(k, scores, state.count)
      state.count = changed.count
      state.splits += changed.splits
      state.pruned += changed.pruned
    }
    return loss
  }
  const measure = (frame, preview = false) => {
    const mse = k.frame(state.count, frame)
    return { mse, ...(preview ? { rgba: k.preview(frame.width, frame.height) } : {}) }
  }
  return { state, update, measure, save, trainCount, cloud: () => trainedCloud(k.params, state.count) }
}
