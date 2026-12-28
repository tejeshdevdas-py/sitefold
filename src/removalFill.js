import { scaledSize } from './removalMask.js'

function resample({ data, width, height }, mask, w, h, mixedIsUnknown) {
  const stride = data.length / (width * height)
  const color = new Float32Array(w * h * 3),
    unknown = new Uint8Array(w * h)
  let total = 0,
    red = 0,
    green = 0,
    blue = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const left = Math.floor((x * width) / w),
        right = Math.floor(((x + 1) * width) / w),
        top = Math.floor((y * height) / h),
        bottom = Math.floor(((y + 1) * height) / h)
      const j = y * w + x
      let n = 0,
        r = 0,
        g = 0,
        b = 0
      for (let iy = top; iy < bottom; iy++) {
        for (let ix = left; ix < right; ix++) {
          const i = iy * width + ix
          if (mask[i]) continue
          n++
          r += data[i * stride]
          g += data[i * stride + 1]
          b += data[i * stride + 2]
        }
      }
      unknown[j] = Number(n === 0 || (mixedIsUnknown && 2 * n < (right - left) * (bottom - top)))
      if (unknown[j]) continue
      color[j * 3] = r / n
      color[j * 3 + 1] = g / n
      color[j * 3 + 2] = b / n
      total += n
      red += r
      green += g
      blue += b
    }
  }
  return {
    width: w,
    height: h,
    data: color,
    mask: unknown,
    mean: total ? [red / total, green / total, blue / total] : [128, 128, 128],
  }
}

function sample(data, width, height, x, y, color) {
  x = Math.max(0, Math.min(width - 1, x))
  y = Math.max(0, Math.min(height - 1, y))
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy,
    a = (iy * width + ix) * 3,
    b = a + (ix < width - 1 ? 3 : 0),
    c = a + (iy < height - 1 ? width * 3 : 0),
    d = c + b - a
  for (let k = 0; k < 3; k++) {
    const top = data[a + k] * (1 - fx) + data[b + k] * fx
    const bottom = data[c + k] * (1 - fx) + data[d + k] * fx
    color[k] = top * (1 - fy) + bottom * fy
  }
}

function rgbDistance(rgb, a, b) {
  return (rgb[a] - rgb[b]) ** 2 + (rgb[a + 1] - rgb[b + 1]) ** 2 + (rgb[a + 2] - rgb[b + 2]) ** 2
}

// Color agrees along the direction of an occluded seam and disagrees across it.
function traceLine(level, sum, weights, step, start, length, axisWeight) {
  const { data, mask, width, height } = level
  let last = -1
  for (let k = 0; k <= length; k++) {
    if (k < length && mask[start + k * step]) continue
    const n = k - last - 1,
      firstKnown = last >= 0,
      lastKnown = k < length
    if (n > 0 && (firstKnown || lastKnown)) {
      const a = (start + (firstKnown ? last : k) * step) * 3,
        b = (start + (lastKnown ? k : last) * step) * 3
      const contrast = rgbDistance(data, a, b)
      const certainty = firstKnown && lastKnown ? 1 : 0.09
      const ratio = n / Math.max(1, Math.min(width, height))
      const weight = (certainty * axisWeight) / ((1 + ratio) * (1 + contrast / 570))
      for (let t = 1; t <= n; t++) {
        const index = start + (last + t) * step,
          blend = t / (n + 1)
        const strength = certainty === 1 ? weight : weight / (1 + ratio * 3)
        weights[index] += strength
        for (let c = 0; c < 3; c++)
          sum[index * 3 + c] += strength * (data[a + c] * (1 - blend) + data[b + c] * blend)
      }
    }
    last = k
  }
}

function structure(level) {
  const { width, height, mask, data, mean } = level
  const weights = new Float32Array(mask.length),
    sum = new Float32Array(data.length)
  const coarse =
    Math.max(width, height) >= 70 &&
    resample(level, mask, Math.ceil(width / 2), Math.ceil(height / 2), false)
  const lower = coarse && structure(coarse)
  for (let y = 0; y < height; y++) traceLine(level, sum, weights, 1, y * width, width, 1.15)
  for (let x = 0; x < width; x++) traceLine(level, sum, weights, width, x, height, 1)
  for (const sign of [-1, 1]) {
    for (let x = 0; x < width; x++) {
      const room = sign === 1 ? width - x : x + 1
      traceLine(level, sum, weights, width + sign, x, Math.min(room, height), 0.56)
    }
    const edge = sign === 1 ? 0 : width - 1
    for (let y = 1; y < height; y++)
      traceLine(level, sum, weights, width + sign, y * width + edge, Math.min(width, height - y), 0.56)
  }
  const rgb = new Float32Array(data.length),
    background = [0, 0, 0]
  for (let i = 0; i < mask.length; i++) {
    const w = weights[i]
    let smooth = mean
    if (mask[i] && lower) {
      sample(
        lower,
        coarse.width,
        coarse.height,
        (i % width) / 2 - 0.25,
        Math.floor(i / width) / 2 - 0.25,
        background,
      )
      smooth = background
    }
    for (let c = 0; c < 3; c++)
      rgb[i * 3 + c] = mask[i]
        ? (sum[i * 3 + c] + Math.max(0.018, 0.13 - w) * smooth[c]) / (w + Math.max(0.018, 0.13 - w))
        : data[i * 3 + c]
  }
  return rgb
}

function textureSources(level, guide) {
  const { width, height, mask } = level
  const donors = new Int32Array(mask.length).fill(-1),
    safe = new Uint8Array(mask.length),
    smooth = new Float32Array(guide.length),
    candidates = []
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x
      let support = 0
      for (let a = -2; a <= 2; a++) {
        for (let b = -2; b <= 2; b++) support += 1 - mask[i + a * width + b]
      }
      if (support !== 25) continue
      safe[i] = 1
      candidates.push(i)
      for (let a = -2; a <= 2; a++) {
        for (let b = -2; b <= 2; b++) {
          const at = (i + a * width + b) * 3
          for (let c = 0; c < 3; c++) smooth[i * 3 + c] += guide[at + c] / 25
        }
      }
    }
  }
  if (!candidates.length) return { donors, smooth }

  let randomState = 17041
  const random = (n) => {
    randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0
    return Math.floor((randomState / 4294967296) * n)
  }
  const deltas = [0, -2, 2, -2 * width, 2 * width]
  const initialRadius = Math.max(width, height) >> 1
  for (let pass = 0; pass < 4; pass++) {
    const direction = pass % 2 ? -1 : 1
    for (let j = 0; j < mask.length; j++) {
      const i = direction === 1 ? j : mask.length - 1 - j
      if (!mask[i]) continue
      const x = i % width,
        y = Math.floor(i / width)
      let best = -1,
        error = Infinity
      const compare = (k) => {
        if (!safe[k]) return
        const dx = (k % width) - x,
          dy = Math.floor(k / width) - y
        let score = rgbDistance(guide, i * 3, k * 3) + 0.052 * (dx * dx + dy * dy)
        if (x >= 2 && x < width - 2 && y >= 2 && y < height - 2) {
          for (const d of deltas) {
            if (!d) continue
            score += (mask[i + d] ? 0.25 : 0.75) * rgbDistance(guide, (i + d) * 3, (k + d) * 3)
          }
        }
        if (score < error) {
          error = score
          best = k
        }
      }
      compare(donors[i])
      if (direction === 1 ? x > 0 : x < width - 1) {
        const near = donors[i - direction]
        if (near >= 0 && (near % width) + direction >= 0 && (near % width) + direction < width)
          compare(near + direction)
      }
      const vertical = donors[i - width * direction]
      if (vertical >= 0) compare(vertical + width * direction)
      compare(candidates[random(candidates.length)])
      for (let r = initialRadius; r > 1; r >>= 1) {
        const nearX = (best % width) + random(r * 2 + 1) - r,
          nearY = Math.floor(best / width) + random(r * 2 + 1) - r
        if (nearX >= 0 && nearX < width && nearY >= 0 && nearY < height) compare(nearY * width + nearX)
      }
      donors[i] = best
    }
  }
  return { donors, smooth }
}

export function fillRemoval(image, mask) {
  const { data, width, height } = image
  if (mask.length !== width * height || data.length !== mask.length * 4)
    throw Error('Photo and mask dimensions differ.')
  const selected = mask.reduce((count, value) => count + value, 0)
  if (!selected) throw Error('Select or brush an area to remove.')
  if (selected > 0.72 * mask.length)
    throw Error('Keep at least 28% of the photo available as background.')
  const [w, h] = scaledSize(width, height, 380)
  const working = resample(image, mask, w, h, true)
  const guide = structure(working)
  const { donors, smooth } = textureSources(working, guide)
  const output = new Uint8ClampedArray(data)
  const rgb = [0, 0, 0]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mask[i]) continue
      const fx = ((x + 0.5) * w) / width - 0.5,
        fy = ((y + 0.5) * h) / height - 0.5
      sample(guide, w, h, fx, fy, rgb)
      const ix = Math.round(fx),
        iy = Math.round(fy),
        donor = donors[iy * w + ix]
      if (donor >= 0) {
        const ux = Math.round(x + (((donor % w) - ix) * width) / w),
          uy = Math.round(y + ((Math.floor(donor / w) - iy) * height) / h)
        const source = uy * width + ux
        if (ux >= 0 && ux < width && uy >= 0 && uy < height && !mask[source]) {
          for (let c = 0; c < 3; c++)
            rgb[c] += Math.max(-35, Math.min(35, data[source * 4 + c] - smooth[donor * 3 + c])) * 0.77
        }
      }
      output.set(rgb, i * 4)
    }
  }
  return { data: output, width, height }
}
