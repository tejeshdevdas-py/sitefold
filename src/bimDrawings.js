import { bounds, edges, inside, lengthText, signed } from './geometry.js'
import { INFILL_HALF, wallBlocks, wallProfile } from './bimModel.js'

const EPS = 0.000001

export const directions = {
  North: (p) => ({ x: -p.x, y: p.y }),
  East: (p) => ({ x: -p.y, y: -p.x }),
  South: (p) => ({ x: p.x, y: -p.y }),
  West: (p) => ({ x: p.y, y: p.x }),
}

export const cutAxes = {
  EW: { name: 'East–west', view: 'South', coordinate: 'y', min: 'y', max: 'b' },
  NS: { name: 'North–south', view: 'East', coordinate: 'x', min: 'x', max: 'r' },
}

function staircaseBlocks(stair) {
  const { a, b, far, n, rise } = stair
  const dx = (b.x - a.x) / n
  const dy = (b.y - a.y) / n
  const t = { x: far.x - a.x, y: far.y - a.y }
  return Array.from({ length: n }, (_, i) => {
    const p = { x: a.x + dx * i, y: a.y + dy * i }
    const q = { x: p.x + dx, y: p.y + dy }
    return {
      points: [p, q, { x: q.x + t.x, y: q.y + t.y }, { x: p.x + t.x, y: p.y + t.y }],
      type: 'stair',
      bottom: 0,
      top: (i + 1) * rise,
    }
  })
}

function levelParts(level, section) {
  const parts = level.slabs.map((s) => ({ ...s, type: 'slab' }))
  for (const wall of level.walls) {
    parts.push(...wallBlocks(wall))
    for (const opening of wall.openings) {
      if (opening.type === 'passage') continue
      parts.push({
        ...opening,
        points: wallProfile(wall, opening.start, opening.end, INFILL_HALF[opening.type]),
      })
    }
  }
  if (section) {
    parts.push(...level.stairs.flatMap(staircaseBlocks))
    parts.push(...level.fixtures.map((f) => ({ ...f, type: 'fixture' })))
  }
  return parts
}

function frontFaces(parts, frame) {
  const result = []
  for (const p of parts) {
    const points = p.points.map(frame)
    const wind = Math.sign(signed(points))
    for (const [a, b] of edges(points)) {
      if ((b.x - a.x) * wind <= EPS) continue
      const [l, r] = a.x < b.x ? [a, b] : [b, a]
      const slope = (r.y - l.y) / (r.x - l.x)
      result.push({
        x0: l.x,
        x1: r.x,
        z0: p.bottom,
        z1: p.top,
        depth: (x) => l.y + slope * (x - l.x),
        type: p.type,
        shade: Math.abs(slope) < EPS ? 0 : 1,
        order: result.length,
      })
    }
  }
  return result.sort((a, b) => a.x0 - b.x0)
}

function overlap(f, g) {
  const x0 = Math.max(f.x0, g.x0)
  const x1 = Math.min(f.x1, g.x1)
  const z0 = Math.max(f.z0, g.z0)
  const z1 = Math.min(f.z1, g.z1)
  if (x1 - x0 <= EPS || z1 - z0 <= EPS) return null
  return { x0, x1, z0, z1 }
}

function obscured(f, g) {
  const box = overlap(f, g)
  if (!box) return null
  const gap = (x) => f.depth(x) - g.depth(x)
  const a = gap(box.x0)
  const b = gap(box.x1)
  if (Math.abs(a) <= EPS && Math.abs(b) <= EPS) return g.order < f.order ? box : null
  if (a <= 0 && b <= 0) return null
  if (a < 0 || b < 0) {
    const cross = box.x0 + (box.x1 - box.x0) * (a / (a - b))
    if (a < 0) box.x0 = cross
    else box.x1 = cross
  }
  return box
}

function subtract(box, cut) {
  const hit = overlap(box, cut)
  if (!hit) return [box]
  const parts = [
    { ...box, x1: hit.x0 },
    { ...box, x0: hit.x1 },
    { ...hit, z0: box.z0, z1: hit.z0 },
    { ...hit, z0: hit.z1, z1: box.z1 },
  ]
  return parts.filter((r) => r.x1 - r.x0 > EPS && r.z1 - r.z0 > EPS)
}

function visibleFaces(parts, frame) {
  const faces = frontFaces(parts, frame)
  const result = []
  for (const face of faces) {
    let visible = [face]
    for (const other of faces) {
      if (other.x0 >= face.x1 - EPS || !visible.length) break
      if (other === face) continue
      const cut = obscured(face, other)
      if (cut) visible = visible.flatMap((piece) => subtract(piece, cut))
    }
    for (const box of visible) result.push({ ...box, type: face.type, shade: face.shade })
  }
  return result
}

function intervals(points, frame, cut) {
  const outline = points.map(frame)
  const stops = []
  const limits = []
  for (const [a, b] of edges(outline)) {
    const u = a.y - cut
    const v = b.y - cut
    if (Math.abs(u) <= EPS) stops.push(a.x)
    if (Math.abs(u) <= EPS && Math.abs(v) <= EPS) limits.push([Math.min(a.x, b.x), Math.max(a.x, b.x)])
    if (u * v < 0) stops.push(a.x + ((b.x - a.x) * u) / (u - v))
  }
  stops.sort((a, b) => a - b)
  const hits = []
  for (let i = 1; i < stops.length; i++) {
    const x0 = stops[i - 1]
    const x1 = stops[i]
    if (x1 - x0 <= EPS) continue
    const x = (x0 + x1) / 2
    if (inside({ x, y: cut }, outline) || limits.some(([a, b]) => a <= x && x <= b)) hits.push([x0, x1])
  }
  return hits
}

function sliceParts(parts, frame, depth) {
  return parts.flatMap((p) => {
    let hits = intervals(p.points, frame, depth)
    for (const hole of p.holes || []) {
      for (const [a, b] of intervals(hole.points, frame, depth)) {
        hits = hits.flatMap(([l, r]) => {
          if (a >= r || b <= l) return [[l, r]]
          return [
            [l, Math.max(l, a)],
            [Math.min(r, b), r],
          ].filter(([x0, x1]) => x1 - x0 > EPS)
        })
      }
    }
    return hits.map(([x0, x1]) => ({ x0, x1, z0: p.bottom, z1: p.top, type: p.type, shade: 0 }))
  })
}

export function buildingDrawing(model, { side = 'North', axis, coordinate } = {}) {
  const section = cutAxes[axis]
  const frame = directions[section?.view || side]
  const depth = section ? -coordinate : 0
  const parts = model.levels.flatMap((level) =>
    levelParts(level, !!section).map((part) => ({
      ...part,
      bottom: part.bottom + level.elevation,
      top: part.top + level.elevation,
    })),
  )
  const shapes = section ? sliceParts(parts, frame, depth) : visibleFaces(parts, frame)
  const range = bounds(parts.flatMap((p) => p.points.map(frame)))
  const occupied = model.levels.filter((l) => l.slabs.length)
  const levels = model.levels.map(({ elevation, floor }) => ({ elevation, name: floor.name }))
  return {
    shapes,
    levels,
    x0: range.x,
    x1: range.r,
    bottom: Math.min(
      0,
      ...occupied.flatMap((level) => level.slabs.map((s) => level.elevation + s.bottom)),
    ),
    top: Math.max(0, ...model.levels.map((level) => level.elevation + level.height)),
  }
}

const escape = (value) =>
  String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '\ufffd')
    .replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c],
    )
const num = (v) => Number(v.toFixed(5))
const palette = {
  wall: ['#d3d9d5', '#b9c3be'],
  slab: ['#7c8b87', '#73827e'],
  window: ['#608f99', '#477b83'],
  door: ['#a47d54', '#956c46'],
  fixture: ['#94a9a2', '#819990'],
  stair: ['#a39278', '#958064'],
}

export function drawingSVG(
  drawing,
  { project, title, caption, units = 'm', isSection = false, compact = false },
) {
  const { x0, x1, bottom, top, shapes, levels } = drawing
  const scale = Math.min(
    (compact ? 226 : 735) / Math.max(x1 - x0, 0.1),
    (compact ? 244 : 415) / Math.max(top - bottom, 0.1),
  )
  const left = compact ? 15 : 44
  const header = compact ? 73 : 105
  const right = left + (x1 - x0) * scale
  const height = header + 72 + (top - bottom) * scale
  const width = compact ? 344 : Math.max(530, right + 192)
  const x = (value) => left + (value - x0) * scale
  const y = (value) => header + (top - value) * scale
  const line = (ax, ay, bx, by, options = '') =>
    '<line x1="' +
    num(ax) +
    '" y1="' +
    num(ay) +
    '" x2="' +
    num(bx) +
    '" y2="' +
    num(by) +
    '" ' +
    options +
    '/>'
  const text = (px, py, value, options = '') =>
    '<text x="' + num(px) + '" y="' + num(py) + '" ' + options + '>' + escape(value) + '</text>'
  const cutColor = { ...palette, wall: ['#394b46'], slab: ['#596c65'] }
  const rectangles = shapes.map((r) => {
    const fill = (isSection ? cutColor : palette)[r.type][isSection ? 0 : r.shade]
    return (
      '<rect x="' +
      num(x(r.x0)) +
      '" y="' +
      num(y(r.z1)) +
      '" width="' +
      num((r.x1 - r.x0) * scale) +
      '" height="' +
      num((r.z1 - r.z0) * scale) +
      '" fill="' +
      fill +
      '" stroke="' +
      fill +
      '" stroke-width=".34"/>'
    )
  })
  const guides = []
  let priorY = -Infinity
  for (const level of [...levels].reverse()) {
    const gy = y(level.elevation)
    const labelY = Math.max(gy, priorY + (compact ? 22 : 27))
    priorY = labelY
    guides.push(
      line(left - 9, gy, right + 13, gy, 'stroke="#9ca9a2" stroke-dasharray="4 4"'),
      line(right + 14, gy, right + (compact ? 16 : 22), labelY, 'stroke="#47554e"'),
      text(
        right + (compact ? 20 : 27),
        labelY + 3,
        (level.name || 'Level').slice(0, compact ? 16 : 22),
        compact ? 'font-size="8"' : 'font-size="11"',
      ),
      text(
        right + (compact ? 20 : 27),
        labelY + (compact ? 13 : 15),
        (level.elevation >= 0 ? '+' : '') + lengthText(level.elevation, units),
        compact ? 'font-size="8" fill="#54645b"' : 'font-size="9" fill="#54645b"',
      ),
    )
  }
  const effectiveHeight = Math.max(height, priorY + 40)
  const scaleMetres = units === 'ft' ? 0.3048 : 1
  const tick = scale * scaleMetres
  const minBar = compact ? 35 : 45
  const unitCount = tick < minBar ? Math.ceil(minBar / tick) : 1
  const bar = tick * unitCount
  const baseline = effectiveHeight - 37
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      num(width) +
      '" height="' +
      num(effectiveHeight) +
      '" viewBox="0 0 ' +
      num(width) +
      ' ' +
      num(effectiveHeight) +
      '" role="img" aria-label="' +
      escape(title) +
      '">',
    '<title>' + escape(title) + '</title>',
    '<desc>' + escape(caption) + '</desc>',
    '<rect width="100%" height="100%" fill="#fff"/>',
    '<g fill="#20312a" font-family="system-ui, sans-serif">',
    text(
      left,
      compact ? 23 : 36,
      project,
      compact ? 'font-size="10" fill="#54645b"' : 'font-size="13" fill="#54645b"',
    ),
    text(
      left,
      compact ? 43 : 62,
      title,
      compact ? 'font-size="17" font-weight="650"' : 'font-size="23" font-weight="650"',
    ),
    text(
      left,
      compact ? 58 : 82,
      caption,
      compact ? 'font-size="9" fill="#54645b"' : 'font-size="10" fill="#54645b"',
    ),
    ...rectangles,
    ...guides,
    line(left, baseline, left + bar, baseline, 'stroke="#20312a" stroke-width="2"'),
    line(left, baseline - 4, left, baseline + 4, 'stroke="#20312a"'),
    line(left + bar, baseline - 4, left + bar, baseline + 4, 'stroke="#20312a"'),
    text(left, baseline + 17, '0', 'font-size="9"'),
    text(left + bar, baseline + 17, unitCount + ' ' + units, 'font-size="9" text-anchor="end"'),
    '</g></svg>',
  ].join('')
}
