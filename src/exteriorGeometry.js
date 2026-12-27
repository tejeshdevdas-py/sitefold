import * as T from 'three'
import { addSurvey } from './surveyGeometry.js'
import { dist, edges, mix } from './geometry.js'
import { exteriorFrame, sides, validateJpeg } from './exterior.js'
import { contours, corner, faceOf, faceU, roofGeometry } from './roofGeometry.js'

const eps = 0.001
const thickness = 0.081

// Keep the room's edge direction. Clockwise outlines put the outside normal
// on (dy, -dx). A neighbour can cover only part of an edge, including the
// middle of a wall that also contains a window on the exposed portion.
export function exteriorWalls(rooms, angle = 0) {
  const turn = (angle * Math.PI) / 180,
    c = Math.cos(turn),
    s = Math.sin(turn)
  const local = (p) => ({ x: c * p.x + s * p.y, y: c * p.y - s * p.x })
  const all = rooms.flatMap((room) =>
    edges(room.points.map(local)).map(([a, b], i) => {
      const len = dist(a, b)
      const n = { x: (b.y - a.y) / len, y: (a.x - b.x) / len }
      return { room, a, b, len, n, i }
    }),
  )
  const walls = []
  for (const { room, a, b, len, n, i } of all) {
    const cuts = []
    const offset = (p) => (p.x - a.x) * n.x + (p.y - a.y) * n.y
    const along = (p) => (p.y - a.y) * n.x - (p.x - a.x) * n.y
    const interval = (lo, hi, type) => {
      lo = Math.max(0, lo)
      hi = Math.min(len, hi)
      if (hi - lo > eps) cuts.push({ lo, hi, type })
    }
    for (const w of all) {
      if (w.room === room || n.x * w.n.x + n.y * w.n.y >= 0) continue
      if (Math.abs(offset(w.a)) < eps && Math.abs(offset(w.b)) < eps)
        interval(along(w.b), along(w.a), 'inside')
    }
    for (const o of room.openings || [])
      if (o.edge === i) interval(o.t * len - o.width / 2, o.t * len + o.width / 2, o.type)
    const stops = [0, len, ...cuts.flatMap((o) => [o.lo, o.hi])].sort((a, b) => a - b)
    for (let j = 1; j < stops.length; j++) {
      const lo = stops[j - 1],
        hi = stops[j],
        t = (lo + hi) / 2
      if (hi - lo < 1e-7) continue
      const type = cuts.find((o) => t >= o.lo && t <= o.hi)?.type || 'wall'
      if (type === 'inside') continue
      walls.push({
        a: mix(a, b, lo / len),
        b: mix(a, b, hi / len),
        height: room.height,
        n,
        type,
        side: faceOf(n),
      })
    }
  }
  return walls
}

function facade(walls, elevation, frame, faces, emit) {
  for (const { a, b, n, prev, next, height, type, side } of walls) {
    if (!faces[side]?.src) continue
    const u = faceU(side, a, frame),
      v = faceU(side, b, frame)
    const panel = (name, lo, hi, offset = thickness) => {
      if (hi - lo < 1e-6) return
      const left = corner(a, n, prev, offset),
        right = corner(b, n, next, offset)
      const point = (p, h, u) => ({ ...p, h, u, v: (elevation + h) / frame.height })
      emit(name, side, [
        point(left, lo, u),
        point(left, hi, u),
        point(right, hi, v),
        point(right, lo, v),
      ])
    }
    if (type === 'wall') panel('wall', 0, height)
    else {
      const sill = type === 'window' ? Math.min(0.84, height) : 0
      const lintel = Math.min(height, type === 'window' ? 2.04 : 2.1)
      panel('wall', 0, sill)
      panel('wall', lintel, height)
      // Recessed, front-facing inserts use the same projection as the wall.
      // From indoors only the surveyed opening and original glass are visible.
      if (type === 'window' || type === 'door') panel(type, sill, lintel, 0.066)
      // Cover the outer edge of the projecting sill. A small difference
      // between the measured and photographed heights should not draw a
      // second white frame across the reflection.
      if (type === 'window' && sill < lintel) panel('window', sill - 0.028, sill + 0.028, 0.11)
    }
  }
}

function imageFor(part, side, { faces, roof }) {
  if (part === 'gable') return faces[side]?.gable
  if (part === 'slope') {
    if (roof.src || side === 'flat') return roof.src
    const i = sides.indexOf(side)
    for (const offset of [0, 1, 3, 2]) {
      const src = faces[sides[(i + offset) % 4]]?.slope
      if (src) return src
    }
  }
  if (['wall', 'window', 'door'].includes(part)) return faces[side]?.src
}

function batch(group, material) {
  const buffers = new Map()
  function emit(part, side, poly) {
    const name = side ? part + ' ' + side : part
    if (!buffers.has(name)) buffers.set(name, { pos: [], uv: [], part, side })
    const { pos, uv } = buffers.get(name)
    for (let i = 2; i < poly.length; i++) {
      const points = [poly[0], poly[i - 1], poly[i]]
      for (const p of points) {
        pos.push(p.x, p.h, p.y)
        uv.push(p.u ?? 0, p.v ?? 0)
      }
    }
  }
  function finish() {
    for (const [name, { pos, uv, part, side }] of buffers) {
      const shape = new T.BufferGeometry()
      shape.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
      shape.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      shape.computeVertexNormals()
      const mesh = new T.Mesh(shape, material(part, side))
      mesh.name = name
      mesh.receiveShadow = true
      mesh.castShadow = !['window', 'door', 'wall'].includes(part)
      group.add(mesh)
    }
  }
  return { emit, finish }
}

const colors = {
  slope: '#454f54',
  soffit: '#e0d9c9',
  fascia: '#5c6769',
  drip: '#303b3f',
  attic: '#ece4d7',
  gable: '#eae3d5',
}

// Only bounded, inline JPEGs can ever reach the decoder. Never give TextureLoader
// or a browser image element an arbitrary URL from a project file.
function texture(src, limit = 2048) {
  try {
    validateJpeg(src, limit)
  } catch {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') return resolve(null)
    const image = new Image()
    image.onerror = () => resolve(null)
    image.onload = () => {
      if (
        !image.naturalWidth ||
        !image.naturalHeight ||
        image.naturalWidth > limit ||
        image.naturalHeight > limit
      )
        return resolve(null)
      const map = new T.Texture(image)
      map.userData.mimeType = 'image/jpeg'
      map.colorSpace = T.SRGBColorSpace
      map.anisotropy = 4
      map.needsUpdate = true
      resolve(map)
    }
    image.src = src
  })
}

// Install the same geometry in the viewer and the exported scene. Materials
// can switch between survey images and neutral finishes without a rebuild.
export function addExterior(model, layers, exterior, { roof = true, onReady } = {}) {
  if (!exterior || !model.levels.length) return
  if (exterior.version === 2) return addSurvey(model, layers, exterior, { roof, onReady, texture })
  const { angle, faces } = exterior
  const levels = model.levels,
    top = levels.at(-1)
  const floors = Array.from({ length: top.index + 1 }, () => ({ rooms: [] }))
  for (const l of levels) floors[l.index] = l.floor
  const frame = exteriorFrame(floors, angle)
  const skins = [],
    images = new Map(),
    slots = new Map()
  let disposed = false,
    photos = true,
    bytes = 0
  function apply(slot) {
    const { material, map, color } = slot
    const next = photos ? map : null
    if (material.map !== next) {
      material.map = next
      material.color.set(next ? '#ffffff' : color)
      material.needsUpdate = true
    }
  }
  function make(part, side) {
    const key = part + ' ' + side
    if (slots.has(key)) return slots.get(key).material
    const src = imageFor(part, side, exterior)
    const color = colors[part] || '#e6ded2'
    const material = new T.MeshStandardMaterial({
      name: key.trim(),
      color,
      roughness: part === 'window' ? 0.26 : 0.87,
      metalness: part === 'drip' ? 0.32 : 0,
    })
    const slot = { material, color, map: null }
    slots.set(key, slot)
    if (src) {
      if (!images.has(src)) {
        bytes += src.length
        images.set(src, bytes <= 28000000 ? texture(src) : Promise.resolve(null))
      }
      images.get(src).then((map) => {
        if (!disposed && map) {
          slot.map = map
          apply(slot)
        }
      })
    }
    return material
  }
  const group = (layer, name) => {
    const g = new T.Group()
    g.rotation.y = (-angle * Math.PI) / 180
    g.name = name
    layer.add(g)
    return g
  }
  let roofPaths
  if (sides.some((s) => faces[s]?.src)) {
    for (const [i, l] of levels.entries()) {
      const walls = exteriorWalls(l.floor.rooms, angle)
      const paths = contours(walls)
      if (l === top && !l.floor.rooms.some((r) => r.kind === 'balcony')) roofPaths = paths
      const skin = group(layers[i], 'Exterior')
      const builder = batch(skin, make)
      facade(walls, l.elevation, frame, faces, builder.emit)
      builder.finish()
      skins.push(skin)
    }
  }
  let deck
  if (roof) {
    const rooms = top.floor.rooms.filter((r) => r.kind !== 'balcony')
    const paths = roofPaths ?? contours(exteriorWalls(rooms, angle))
    deck = group(layers.at(-1), 'Roof structure')
    const builder = batch(deck, make)
    roofGeometry(paths, exterior.roof, top.height, builder.emit)
    builder.finish()
  }
  const ready = Promise.all([...images.values()]).then((loaded) => {
    if (!disposed) onReady?.()
    return loaded.every(Boolean)
  })
  return {
    ready,
    deck,
    show(includePhotos, showRoof) {
      if (deck) deck.visible = showRoof
      for (const skin of skins) skin.visible = includePhotos
      if (photos !== includePhotos) {
        photos = includePhotos
        slots.forEach(apply)
      }
    },
    dispose() {
      disposed = true
      for (const pending of images.values()) pending.then((map) => map?.dispose())
    },
  }
}
