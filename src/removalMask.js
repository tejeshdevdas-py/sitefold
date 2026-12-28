export function scaledSize(width, height, limit) {
  const scale = Math.min(1, limit / Math.max(width, height))
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
}

function colorDistance(a, r, g, b) {
  const dr = a[0] - r,
    dg = a[1] - g,
    db = a[2] - b
  const lum = 0.21 * dr + 0.72 * dg + 0.07 * db
  return Math.sqrt(lum * lum + 0.35 * ((dr - dg) ** 2 + (db - dg) ** 2))
}

function sideColor(data, width, height, y, side) {
  const span = Math.max(3, Math.round(width * 0.065))
  const left = side ? width - span : 0
  const colors = [[], [], []]
  for (let dy = -2; dy <= 2; dy++) {
    const row = Math.min(height - 1, Math.max(0, y + dy))
    for (let x = left; x < left + span; x += 2) {
      const i = (row * width + x) * 4
      for (let c = 0; c < 3; c++) colors[c].push(data[i + c])
    }
  }
  return colors.map((values) => values.sort((a, b) => a - b)[values.length >> 1])
}

// Reduce single-pixel color variation before it can join or distort silhouettes.
function smoothColors(data, width, height) {
  const horizontal = new Uint8ClampedArray(data.length)
  const output = new Uint8ClampedArray(data.length)
  const row = width * 4
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * row + x * 4
      const left = x > 0 ? i - 4 : i
      const right = x < width - 1 ? i + 4 : i
      for (let c = 0; c < 3; c++)
        horizontal[i + c] = (data[left + c] + 2 * data[i + c] + data[right + c]) / 4
    }
  }
  for (let y = 0; y < height; y++) {
    const above = y > 0 ? row : 0
    const below = y < height - 1 ? row : 0
    for (let x = 0; x < width; x++) {
      const i = y * row + x * 4
      for (let c = 0; c < 3; c++)
        output[i + c] =
          (horizontal[i - above + c] + 2 * horizontal[i + c] + horizontal[i + below + c]) / 4
    }
  }
  return output
}

function areaMask(mask, width, height, radius, grow) {
  if (!radius) return mask
  const temp = new Uint8Array(mask.length),
    output = new Uint8Array(mask.length)
  const x = [-radius, radius],
    y = [-radius * width, radius * width]
  const apply = (source, target, step, count, lines, offsets) => {
    for (let line = 0; line < lines; line++) {
      const start = step === 1 ? line * width : line
      const span = Math.min(count - 1, radius)
      let total = 0
      for (let i = 0; i <= span; i++) total += source[start + i * step]
      for (let i = 0; i < count; i++) {
        const index = start + i * step
        const length = Math.min(count - 1, i + radius) - Math.max(0, i - radius) + 1
        target[index] = Number(grow ? total > 0 : total === length)
        if (i >= radius) total -= source[index + offsets[0]]
        if (i + radius + 1 < count) total += source[index + offsets[1] + step]
      }
    }
  }
  apply(mask, temp, 1, width, height, x)
  apply(temp, output, width, height, width, y)
  return output
}

function components(binary, width, height) {
  const queue = new Int32Array(binary.length)
  const regions = []
  for (let start = 0; start < binary.length; start++) {
    if (!binary[start]) continue
    let head = 0,
      tail = 1,
      left = width,
      right = -1,
      top = height,
      bottom = -1
    binary[start] = 0
    queue[0] = start
    while (head < tail) {
      const i = queue[head++],
        x = i % width,
        y = Math.floor(i / width)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue
          const next = i + dy * width + dx
          if (!binary[next]) continue
          binary[next] = 0
          queue[tail++] = next
        }
      }
    }
    if (tail >= Math.max(16, binary.length * 0.0025))
      regions.push({ pixels: queue.slice(0, tail), left, right, top, bottom })
  }
  return regions
}

function boundaryStrength(data, width, height, region) {
  const { left, right, top, bottom } = region
  const edge = (fixed, from, to, horizontal) => {
    const step = horizontal ? width : 1
    let count = 0,
      aligned = 0
    for (let a = from + 2; a <= to - 2; a += 2) {
      let strongest = 0
      for (let shift = -2; shift <= 2; shift++) {
        const b = fixed + shift
        if (b < 1 || b + 1 >= (horizontal ? height : width)) continue
        const p = (horizontal ? b * width + a : a * width + b) * 4
        const lo = p - step * 4,
          hi = p + step * 4
        const difference =
          Math.abs(data[lo] - data[hi]) +
          Math.abs(data[lo + 1] - data[hi + 1]) +
          Math.abs(data[lo + 2] - data[hi + 2])
        strongest = Math.max(strongest, difference)
      }
      if (strongest > 43) aligned++
      count++
    }
    return aligned / Math.max(1, count)
  }
  return [
    edge(left, top, bottom, false),
    edge(right, top, bottom, false),
    edge(top, left, right, true),
    edge(bottom, left, right, true),
  ]
}

function openingKind(data, width, height, region) {
  const { top, bottom, right, left, pixels } = region
  const w = right - left + 1,
    h = bottom - top + 1,
    density = pixels.length / (w * h)
  if (top > height * 0.36 || w < width * 0.075 || h < height * 0.13 || density < 0.73) return null
  const window = bottom < height * 0.66 && w / h > 0.55
  const door = h > height * 0.43 && w / h < 0.82 && bottom > height * 0.57
  if (!window && !door) return null
  const [lhs, rhs, head, sill] = boundaryStrength(data, width, height, region)
  if (Math.min(lhs, rhs, head) < 0.66 || (window && sill < 0.62)) return null
  return window ? 'Possible window' : 'Possible door'
}

// Finds distinct foreground silhouettes and protects strong upright opening shapes.
export function detectRemoval({ width, height, data: pixels }) {
  if (width < 24 || height < 24) return []
  const data = smoothColors(pixels, width, height)
  const foreground = new Uint8Array(width * height)
  const scores = new Float32Array(foreground.length)
  const left = Array.from({ length: height }, (_, y) => sideColor(data, width, height, y, 0))
  const right = Array.from({ length: height }, (_, y) => sideColor(data, width, height, y, 1))
  for (let y = 1; y < height - 1; y++) {
    const l = left[y],
      r = right[y],
      threshold = 14 + Math.min(8, colorDistance(l, ...r) * 0.09)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x,
        j = i * 4,
        t = x / (width - 1)
      const model = l.map((v, c) => v * (1 - t) + r[c] * t)
      const rgb = [data[j], data[j + 1], data[j + 2]]
      const diff = Math.min(
        colorDistance(model, ...rgb),
        colorDistance(l, ...rgb) * 1.15 + 3,
        colorDistance(r, ...rgb) * 1.15 + 3,
      )
      scores[i] = diff
      foreground[i] = Number(diff > threshold)
    }
  }
  const closed = areaMask(areaMask(foreground, width, height, 1, true), width, height, 1, false)
  const regions = components(closed, width, height)
  return regions
    .map((region) => {
      const { pixels, left, right, top, bottom } = region
      const w = right - left + 1,
        h = bottom - top + 1,
        size = pixels.length / foreground.length
      if (w < width * 0.035 || h < height * 0.045 || size > 0.4) return null
      const opening = openingKind(data, width, height, region)
      const coverage = pixels.length / (w * h)
      const edgeContact = Number(left <= 1) + Number(right >= width - 2) + Number(bottom >= height - 2)
      if (!opening && (top <= 1 || coverage < 0.2 || edgeContact > 1 || bottom < height * 0.36))
        return null
      if (!opening && (w / h > 9 || h / w > 6)) return null
      const mask = new Uint8Array(foreground.length)
      let contrast = 0
      if (opening) {
        for (let y = top; y <= bottom; y++) mask.fill(1, y * width + left, y * width + right + 1)
      } else {
        for (const i of pixels) {
          mask[i] = 1
          contrast += scores[i]
        }
      }
      return {
        sort: opening ? size : size * (0.6 + Math.min(1.5, contrast / pixels.length / 45)),
        name: opening || 'Foreground object',
        kind: opening ? 'opening' : 'candidate',
        mask: areaMask(mask, width, height, opening ? 2 : 1, true),
        width,
        height,
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.sort - a.sort)
    .slice(0, 10)
}

export function decodeRemovalRegions(raw) {
  const { width, height, regions } = raw
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 480 ||
    height > 480 ||
    !Array.isArray(regions) ||
    regions.length > 16
  )
    throw Error('Could not read the on-device masks.')
  return regions.map(({ name, kind, runs }) => {
    if (
      typeof name !== 'string' ||
      name.length > 70 ||
      !['furniture', 'opening', 'unspecified'].includes(kind) ||
      !Array.isArray(runs) ||
      runs.length % 2 ||
      runs.length > 24000 ||
      !runs.length
    )
      throw Error('Could not read the on-device region.')
    const mask = new Uint8Array(width * height)
    let end = 0
    for (let i = 0; i < runs.length; i += 2) {
      const start = runs[i],
        length = runs[i + 1]
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(length) ||
        start < end ||
        length <= 0 ||
        start + length > mask.length
      )
        throw Error('Invalid on-device mask bounds.')
      mask.fill(1, start, start + length)
      end = start + length
    }
    return { name, kind, width, height, mask }
  })
}

function maskOverlap(a, b) {
  let intersection = 0,
    area = 0
  for (let y = 0; y < a.height; y++) {
    const otherRow = Math.floor((y * b.height) / a.height) * b.width
    for (let x = 0; x < a.width; x++) {
      if (!a.mask[y * a.width + x]) continue
      area++
      intersection += b.mask[otherRow + Math.floor((x * b.width) / a.width)]
    }
  }
  return intersection / Math.max(1, area)
}

export function reviewRegions(native, browser) {
  const preferred = native
    .filter(
      (region, i) =>
        region.kind !== 'opening' ||
        !native
          .slice(0, i)
          .some(
            (other) =>
              other.kind === 'opening' &&
              maskOverlap(region, other) > 0.78 &&
              maskOverlap(other, region) > 0.78,
          ),
    )
    .map((region) =>
      region.kind === 'unspecified' &&
      browser.some((other) => other.kind === 'candidate' && maskOverlap(other, region) > 0.56)
        ? { ...region, kind: 'candidate' }
        : region,
    )
  const distinct = browser.filter(
    (region) =>
      !preferred.some(
        (model) =>
          (region.kind !== 'opening' || model.kind === 'opening') && maskOverlap(region, model) > 0.47,
      ),
  )
  let number = 0
  return [...preferred, ...distinct].map((region, id) => ({
    ...region,
    id,
    name: ['candidate', 'unspecified'].includes(region.kind) ? 'Object ' + ++number : region.name,
  }))
}

function writeRegion(target, width, height, region) {
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y * region.height) / height) * region.width
    for (let x = 0; x < width; x++) {
      if (region.mask[row + Math.floor((x * region.width) / width)]) target[y * width + x] = 1
    }
  }
}

function brush(mask, width, height, { points, mode, radius }) {
  const value = Number(mode === 'add')
  const r = Math.max(1, radius * Math.max(width, height))
  const stamp = (x, y) => {
    const minY = Math.max(0, Math.ceil(y - r)),
      maxY = Math.min(height - 1, Math.floor(y + r))
    for (let i = minY; i <= maxY; i++) {
      const span = Math.sqrt(Math.max(0, r * r - (i - y) ** 2))
      const left = Math.max(0, Math.ceil(x - span)),
        right = Math.min(width - 1, Math.floor(x + span))
      if (right >= left) mask.fill(value, i * width + left, i * width + right + 1)
    }
  }
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i].map((v, axis) => v * (axis ? height : width))
    if (i === 0) {
      stamp(x, y)
      continue
    }
    const [px, py] = points[i - 1].map((v, axis) => v * (axis ? height : width))
    const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / Math.max(1, r * 0.6)))
    for (let step = 1; step <= steps; step++) {
      const f = step / steps
      stamp(px + (x - px) * f, py + (y - py) * f)
    }
  }
}

export function composeRemovalMask(width, height, regions, selected, strokes) {
  const removal = new Uint8Array(width * height),
    protectedMask = new Uint8Array(width * height)
  for (const region of regions) {
    if (selected.includes(region.id))
      writeRegion(region.kind === 'opening' ? protectedMask : removal, width, height, region)
  }
  let automatic = areaMask(removal, width, height, Math.round(Math.max(width, height) / 650), true)
  for (const stroke of strokes) brush(automatic, width, height, stroke)
  let area = 0
  for (let i = 0; i < automatic.length; i++) {
    if (protectedMask[i]) automatic[i] = 0
    area += automatic[i]
  }
  return { mask: automatic, protectedMask, area }
}
