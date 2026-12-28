export const stride = 23
export const maxSplats = 60_000
export const maxEdge = 640
const aligned = (n) => Math.ceil(n / 8) * 8

// Each parameter row contains XYZ, opacity logit, three log scales, a unit
// quaternion, RGB, then three view coefficients per color channel.
export async function createKernel(bytes, capacity, maxPixels) {
  if (
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    capacity > maxSplats ||
    !Number.isInteger(maxPixels) ||
    maxPixels < 1 ||
    maxPixels > maxEdge ** 2
  )
    throw Error('Training budget exceeds the local limits.')
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const lib = instance.exports
  let offset = aligned(Number(lib.__heap_base))
  const reserve = (n) => {
    const a = offset
    offset += aligned(n)
    return a
  }
  const size = capacity * stride
  const p = reserve(size * 8),
    g = reserve(size * 8),
    m = reserve(size * 8),
    v = reserve(size * 8)
  const camera = reserve(128),
    pixels = reserve(maxPixels * 4)
  const scratch = reserve(lib.sf_workspace(capacity, maxPixels))
  const pages = Math.ceil((offset - lib.memory.buffer.byteLength) / 65536)
  if (pages > 0) lib.memory.grow(pages)
  const buf = lib.memory.buffer
  const floats = (start) => new Float64Array(buf, start, size)
  const params = floats(p),
    gradient = floats(g),
    first = floats(m),
    second = floats(v)
  const input = new Uint8Array(buf, pixels, maxPixels * 4)
  const projection = new Float64Array(buf, camera, 16)
  const output = new Float64Array(buf, scratch, maxPixels * 8)
  function frame(n, { width, height, rgba, pose }, train = false) {
    if (
      !Number.isInteger(n) ||
      n < 1 ||
      n > capacity ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width * height > maxPixels ||
      rgba.length !== width * height * 4 ||
      pose.length !== 16 ||
      !pose.every(Number.isFinite)
    )
      throw Error('Invalid training frame.')
    input.set(rgba)
    projection.set(pose)
    const loss = lib.sf_frame(p, g, n, camera, pixels, width, height, scratch, +train)
    if (loss === -2)
      throw Error('Too many overlapping splats. Check camera alignment or reduce the detail setting.')
    if (!Number.isFinite(loss) || loss < 0)
      throw Error('No visible samples in a view. Check the image masks and camera coordinates.')
    return loss
  }
  function step(n, t, radius, rate) {
    if (
      !Number.isInteger(n) ||
      n < 1 ||
      n > capacity ||
      !(radius > 0) ||
      !Number.isFinite(radius + rate) ||
      !Number.isInteger(t) ||
      t < 1
    )
      throw Error('Invalid training step.')
    if (!lib.sf_adam(p, g, m, v, n, radius, rate, 1 - 0.9 ** t, 1 - 0.999 ** t))
      throw Error('Training became unstable. Check the calibration and restart.')
  }
  function preview(width, height) {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      for (let j = 0; j < 3; j++) data[4 * i + j] = 255 * output[8 * i + j]
      data[4 * i + 3] = 255
    }
    return data
  }
  return { params, gradient, first, second, frame, step, preview, capacity }
}
