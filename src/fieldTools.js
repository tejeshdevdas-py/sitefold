import { area, bounds, clamp, dist, edges, inside, openingLine, projectOn } from './geometry.js'

const rad = Math.PI / 180
export function solar(latitude, day, hour, north) {
  const g = ((2 * Math.PI) / 365) * (day - 1 + (hour - 12) / 24)
  const { sin, cos } = Math
  const d =
    0.006918 -
    0.399912 * cos(g) +
    0.070257 * sin(g) -
    0.006758 * cos(2 * g) +
    0.000907 * sin(2 * g) -
    0.002697 * cos(3 * g) +
    0.00148 * sin(3 * g)
  const phi = latitude * rad,
    t = (hour - 12) * 15 * rad,
    a = north * rad
  const east = -cos(d) * sin(t),
    south = sin(phi) * cos(d) * cos(t) - cos(phi) * sin(d)
  return {
    x: east * cos(a) - south * sin(a),
    y: east * sin(a) + south * cos(a),
    up: sin(phi) * sin(d) + cos(phi) * cos(d) * cos(t),
  }
}

function sample(room, accept) {
  const b = bounds(room.points)
  const step = Math.max(b.d / 80, b.w / 106, 0.015)
  const cells = [],
    occupied = new Set()
  for (let j = 0; j * step < b.d; j++)
    for (let i = 0; i * step < b.w; i++) {
      const p = { x: b.x + (i + 0.5) * step, y: b.y + (j + 0.5) * step }
      if (!inside(p, room.points) || !accept(p)) continue
      cells.push(p)
      occupied.add(i + j * 256)
    }
  let islands = 0
  for (const key of occupied) {
    const stack = [key]
    occupied.delete(key)
    islands++
    while (stack.length) {
      const t = stack.pop()
      for (const n of [t - 1, t + 1, t - 256, t + 256]) if (occupied.delete(n)) stack.push(n)
    }
  }
  return { cells, step, islands, area: Math.min(area(room.points), cells.length * step * step) }
}

function hit(p, s, [a, b]) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const den = s.x * dy - s.y * dx
  if (Math.abs(den) < 1e-8) return Infinity
  const t = ((a.x - p.x) * dy - (a.y - p.y) * dx) / den
  const u = ((a.x - p.x) * s.y - (a.y - p.y) * s.x) / den
  return t > 0 && u >= 0 && u <= 1 ? t : Infinity
}
export function sunStudy(floor, r, s, sill = 0.9, height = 1.2) {
  const walls = edges(r.points),
    windows = r.openings.filter((o) => o.type === 'window').map((o) => openingLine(r, o))
  const other = floor.rooms
    .filter((q) => q.id !== r.id)
    .flatMap((q) => edges(q.points).map((line) => ({ line, h: q.height })))
  if (other.length > 1500) throw Error('Choose a smaller floor for a daylight study.')
  return sample(r, (p) => {
    if (s.up <= 0) return false
    for (const window of windows) {
      const t = hit(p, s, window)
      if (t * s.up < sill || t * s.up > Math.min(sill + height, r.height)) continue
      if (walls.some((line) => hit(p, s, line) < t - 1e-6)) continue
      if (!other.some((o) => hit(p, s, o.line) * s.up < o.h)) return true
    }
    return false
  })
}

export function accessStudy(r, width) {
  if (!(width > 0)) throw Error('Choose a positive clearance.')
  const walls = edges(r.points)
  const boxes = r.items
    .filter((i) => i.type !== 'rug')
    .map((i) => ({ ...i, c: Math.cos(i.angle * rad), s: Math.sin(i.angle * rad) }))
  const radius = width / 2
  return sample(r, (p) => {
    if (walls.some(([a, b]) => projectOn(p, a, b).distance < radius)) return false
    return boxes.every((o) => {
      const dx = p.x - o.x,
        dy = p.y - o.y
      const x = Math.max(0, Math.abs(dx * o.c + dy * o.s) - o.w / 2),
        y = Math.max(0, Math.abs(dy * o.c - dx * o.s) - o.d / 2)
      return x * x + y * y >= radius * radius
    })
  })
}

function split(span, size, balanced) {
  const remainder = span % size
  if (!remainder || span < size || !balanced)
    return [...Array(Math.floor(span / size)).fill(size), ...(remainder ? [remainder] : [])]
  const first = Math.floor((remainder + size) / 2)
  return [first, ...Array(Math.floor(span / size) - 1).fill(size), size + remainder - first]
}

function pack(w, h, width, height, gap, centerX, centerY) {
  const pieces = [],
    leftovers = []
  let top = 0,
    stock = 0
  for (const d of split(h, height, centerY)) {
    let left = 0
    for (const b of split(w, width, centerX)) {
      pieces.push({ w: b, h: d, left, top })
      left += b
    }
    top += d
  }
  pieces.sort((a, b) => b.w * b.h - a.w * a.h)
  for (const p of pieces) {
    let best = -1
    for (const [i, t] of leftovers.entries())
      if (t.w >= p.w && t.h >= p.h && (best < 0 || leftovers[best].w * leftovers[best].h > t.w * t.h))
        best = i
    const t =
      best < 0 ? { x: 0, y: 0, w: width, h: height, stock: ++stock } : leftovers.splice(best, 1)[0]
    Object.assign(p, { stock: t.stock, x: t.x, y: t.y })
    const wide = t.w - p.w > t.h - p.h
    if (t.w > p.w + gap)
      leftovers.push({ ...t, x: t.x + p.w + gap, w: t.w - p.w - gap, h: wide ? t.h : p.h })
    if (t.h > p.h + gap)
      leftovers.push({ ...t, y: t.y + p.h + gap, w: wide ? p.w : t.w, h: t.h - p.h - gap })
  }
  return {
    count: stock,
    width,
    height,
    roomWidth: w,
    roomHeight: h,
    pieces,
    waste: 1 - (w * h) / (stock * width * height),
  }
}

export function cutPlan(room, tileWidth, tileHeight, kerf = 2) {
  const side = edges(room.points).map((e) => dist(...e))
  const [w, h] = side.map((n) => Math.round(n * 1000))
  const width = Math.round(tileWidth * 1000),
    height = Math.round(tileHeight * 1000)
  if (
    side.length !== 4 ||
    Math.abs(area(room.points) - side[0] * side[1]) > 1e-5 ||
    Math.abs(side[2] - side[0]) > 1e-5 ||
    Math.abs(side[3] - side[1]) > 1e-5
  )
    throw Error('Choose a rectangular room for a cut list.')
  if (
    !(
      width >= 20 &&
      height >= 20 &&
      width <= 10000 &&
      height <= 10000 &&
      kerf >= 0 &&
      kerf <= 20 &&
      Number.isInteger(kerf)
    ) ||
    Math.max(
      Math.ceil(w / width) * Math.ceil(h / height),
      Math.ceil(w / height) * Math.ceil(h / width),
    ) > 4000
  )
    throw Error('Choose a stock size between 20 mm and 10 m with up to 4,000 pieces.')
  const layouts = []
  for (const [x, y] of [
    [width, height],
    [height, width],
  ])
    for (let mask = 0; mask < 4; mask++) layouts.push(pack(w, h, x, y, kerf, mask & 1, mask & 2))
  return layouts.sort((a, b) => a.count - b.count || a.pieces.length - b.pieces.length)[0]
}

export function inspectImage({ width: w, height: h, data }) {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 16 ||
    h < 16 ||
    w * h > 1024 * 1024 ||
    data.length !== w * h * 4
  )
    throw Error('Choose a smaller photo.')
  const tone = new Float32Array(w * h),
    mask = new Uint8Array(w * h)
  let total = 0
  for (let i = 0; i < tone.length; i++)
    total += tone[i] = 0.299 * data[4 * i] + 0.587 * data[4 * i + 1] + 0.114 * data[4 * i + 2]
  const avg = total / tone.length,
    gap = Math.max(4, Math.round(Math.min(w, h) * 0.019))
  for (let y = gap; y < h - gap; y++)
    for (let x = gap; x < w - gap; x++) {
      const i = y * w + x,
        v = tone[i],
        r = data[4 * i],
        g = data[4 * i + 1],
        b = data[4 * i + 2]
      if (v < avg - 10 && r - g > 15 && g - b > 8 && r - b > 40) mask[i] = 2
      else if ([gap, gap * w].some((d) => Math.min(tone[i - d], tone[i + d]) > v + 36)) mask[i] = 1
    }
  const flags = []
  for (let i = 0; i < mask.length; i++) {
    const type = mask[i]
    if (!type) continue
    const queue = [i]
    mask[i] = 0
    let left = w,
      right = 0,
      top = h,
      bottom = 0
    for (let k = 0; k < queue.length; k++) {
      const j = queue[k],
        x = j % w,
        y = Math.floor(j / w)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = j + dy * w + dx
          if (mask[n] === type) {
            queue.push(n)
            mask[n] = 0
          }
        }
    }
    const width = right - left + 1,
      height = bottom - top + 1,
      n = queue.length
    if (type === 1) {
      if (Math.max(width, height) < Math.max(w, h) * 0.09 || n > Math.max(width, height) * gap * 1.6)
        continue
    } else if (n < w * h * 0.004 || n > w * h * 0.35 || n < 0.28 * width * height) continue
    flags.push({
      x: left,
      y: top,
      w: width,
      h: height,
      kind: type === 1 ? 'Dark line' : 'Discoloration',
      n,
    })
  }
  return flags.sort((a, b) => b.n - a.n).slice(0, 12)
}
