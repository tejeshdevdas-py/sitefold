import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { furnish, kit } from './furniture.js'
import { roomFinish } from './finishes.js'
import { stairFlight } from './stairFlight.js'

function canvasTexture(size, paint) {
  const tile = document.createElement('canvas')
  tile.width = tile.height = size
  paint(tile.getContext('2d'), size)
  const texture = new T.CanvasTexture(tile)
  texture.colorSpace = T.SRGBColorSpace
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.anisotropy = 4
  return texture
}

const finishes = {
  oak: ['#977456', '#dcbb92'],
  walnut: ['#533628', '#916343'],
  ash: ['#af9f87', '#e4d7bf'],
  stone: ['#a4a69e', '#d9d9d4', true],
  slate: ['#37424a', '#68737b', true],
  linen: ['#c5b9a5', '#ede5d7'],
}

export function surfaceFinish(room) {
  const finish = roomFinish(room)
  return Object.hasOwn(finishes, finish) ? finish : 'oak'
}

function flooring(finish) {
  const [joint, color, tiled] = finishes[finish]
  const texture = canvasTexture(512, (ctx, size) => {
    let seed = 127
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    ctx.fillStyle = joint
    ctx.fillRect(0, 0, size, size)
    if (finish === 'linen') {
      ctx.fillStyle = color
      for (let y = 0; y < size; y += 2)
        for (let x = 0; x < size; x += 2) {
          ctx.globalAlpha = 0.16 + random() * 0.64
          ctx.fillRect(x, y, 1.65, 1.8)
        }
      return
    }
    const n = tiled ? 4 : 12
    const width = tiled ? size / n : size / 2
    const height = size / n
    for (let i = 0; i < n; i++) {
      const offset = tiled ? 0 : ((i % 3) * width) / 3
      for (let j = -1; j < size / width; j++) {
        const x = offset + j * width
        const y = i * height
        ctx.fillStyle = color
        ctx.fillRect(x, y, width - 1.1, height - 1.1)
        ctx.fillStyle = 'rgba(255,255,255,' + random() * 0.26 + ')'
        ctx.fillRect(x, y, width - 1.1, height - 1.1)
        if (!tiled) {
          ctx.fillStyle = 'rgba(126,74,29,0.076)'
          for (let k = 0; k < 47; k++) {
            ctx.fillRect(
              x + random() * width * 0.51,
              y + random() * height,
              random() * width * 0.49,
              0.5 + random(),
            )
          }
        }
      }
    }
  })
  texture.repeat.set(1 / 2.4, 1 / 2.4)
  return texture
}

function buildWalls(walls, cutaway) {
  const root = new T.Group()
  const batch = kit()
  const plaster = '#f2eee6'
  const trim = '#e2dacd'
  const frame = '#436065'
  const panes = []
  for (const { a, b, type, height } of walls) {
    const x = (a.x + b.x) / 2
    const z = (a.y + b.y) / 2
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const h = cutaway ? Math.min(height, 1.08) : height
    const { box } = batch.local(x, z, angle)
    const sill = Math.min(0.84, h)
    const wall = type === 'wall' ? h : type === 'window' ? sill : 0
    const top = Math.min(h, type === 'window' ? 2.04 : 2.1)
    if (wall > 0) {
      box(plaster, len + 0.12, wall + 0.12, 0.12, 0, (wall - 0.12) / 2, 0)
      box(trim, len + 0.12, 0.091, 0.145, 0, 0.046, 0)
    }
    if (type !== 'wall' && top < h) {
      box(plaster, len, h - top, 0.12, 0, (top + h) / 2, 0)
    }
    if (type === 'wall' || h > top) {
      box('#727b73', len + 0.122, 0.014, 0.122, 0, h + 0.007, 0)
    }
    if (type === 'window' && sill < top) {
      panes.push(new T.PlaneGeometry(len, top - sill).rotateY(-angle).translate(x, (top + sill) / 2, z))
      box(trim, len, 0.053, 0.217, 0, sill, 0)
      for (const edge of [sill + 0.037, top]) box(frame, len, 0.036, 0.063, 0, edge, 0)
      const n = Math.min(48, Math.max(1, Math.ceil(len / 0.89)))
      for (let i = 0; i <= n; i++) {
        box(frame, 0.035, top - sill, 0.057, len * (i / n - 0.5), (top + sill) / 2, 0)
      }
    }
    if (type === 'door') {
      for (const side of [-1, 1])
        box('#b18b67', 0.073, top, 0.155, side * (len / 2 - 0.025), top / 2, 0)
      if (h > top) box('#b18b67', len, 0.071, 0.155, 0, top, 0)
    }
  }
  const mesh = batch.finish()
  if (mesh) {
    mesh.name = 'Walls and trim'
    root.add(mesh)
  }
  if (panes.length) {
    const glass = new T.MeshStandardMaterial({
      color: '#b2e0ea',
      transparent: true,
      opacity: 0.4,
      roughness: 0.3,
      side: T.DoubleSide,
      forceSinglePass: true,
      depthWrite: false,
    })
    const windows = new T.Mesh(mergeGeometries(panes), glass)
    windows.name = 'Windows'
    root.add(windows)
  }
  return root
}

// A scene shares light, textures and materials across storeys. Only the
// finishes used by the visible project need a canvas texture.
export function createSite(extent, height = 0) {
  const scene = new T.Scene()
  const { cx, cy, w, d } = extent
  const diameter = Math.max(4, Math.hypot(w, d, height))
  const sun = new T.DirectionalLight('#fff0d9', 2.25)
  sun.position.set(cx - diameter * 0.43, diameter + height / 2, cy + diameter * 0.52)
  sun.target.position.set(cx, height / 2, cy)
  sun.castShadow = true
  const radius = diameter * 0.68 + 1
  Object.assign(sun.shadow.camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
    near: 0.1,
    far: diameter * 3,
  })
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.00025
  sun.shadow.normalBias = 0.016
  sun.shadow.radius = 3
  const ambient = new T.HemisphereLight('#f0f5ff', '#e7dcc8', 1.84)
  const bounce = new T.DirectionalLight('#f1f5ff', 0.66)
  bounce.position.set(1, 0.4, -1)
  scene.add(sun, sun.target, ambient, bounce)

  const ground = new T.Mesh(
    new T.PlaneGeometry(diameter * 7, diameter * 7),
    new T.ShadowMaterial({ opacity: 0.155 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.set(cx, -0.141, cy)
  ground.receiveShadow = true
  scene.add(ground)
  const textures = new Map(),
    materials = new Map()
  function surface(room) {
    const finish = surfaceFinish(room)
    const tint = Object.hasOwn(finishes, room.finish) ? '#ffffff' : room.color || '#ffffff'
    const key = finish + tint
    if (!textures.has(finish)) textures.set(finish, flooring(finish))
    if (!materials.has(key))
      materials.set(
        key,
        new T.MeshStandardMaterial({
          map: textures.get(finish),
          color: new T.Color(tint).lerp(new T.Color('#ffffff'), finishes[finish][2] ? 0.38 : 0.74),
          roughness: finish === 'linen' ? 1 : 0.89,
        }),
      )
    return materials.get(key)
  }
  const occlusion = canvasTexture(128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, '#26160d66')
    gradient.addColorStop(0.51, '#26160d48')
    gradient.addColorStop(1, '#26160d00')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
  })
  const contact = new T.MeshBasicMaterial({ map: occlusion, transparent: true, depthWrite: false })
  const ceiling = new T.MeshStandardMaterial({ color: '#fffffc', side: T.BackSide })
  const slab = new T.MeshStandardMaterial({ color: '#ae9d88' })
  return {
    scene,
    ground,
    surface,
    contact,
    ceiling,
    slab,
    dispose() {
      const resources = new Set([...textures.values(), occlusion, sun.shadow, contact, ceiling, slab])
      scene.traverse((node) => {
        if (node.geometry) resources.add(node.geometry)
        if (node.material) resources.add(node.material)
      })
      resources.forEach((resource) => resource.dispose())
    },
  }
}

const vertices = (points) => points.map((p) => new T.Vector2(p.x, -p.y))
function outline(room, slots) {
  const shape = new T.Shape(vertices(room.points))
  for (const item of room.items || []) {
    const hole = slots.get(item.id)
    if (hole) shape.holes.push(new T.Path(vertices(hole).reverse()))
  }
  return shape
}

export function buildStorey(
  rooms,
  walls,
  site,
  includeCeilings = true,
  { level, roof = true, interactive = true } = {},
) {
  const group = new T.Group()
  const shadows = []
  const slabs = []
  const caps = []
  const ceilings = new T.Group()
  const furniture = new T.Group()
  const batch = site.fixture ? null : kit()
  const incoming = new Map(level?.landings.map((l) => [l.upperItemId, l.hole]))
  const outgoing = new Map(level?.stairs.map((l) => [l.lowerItemId, l.hole]))
  for (const room of rooms) {
    const shape = outline(room, incoming)
    const surface = new T.ShapeGeometry(shape).rotateX(-Math.PI / 2)
    const floor = new T.Mesh(surface, site.surface(room))
    floor.name = 'Floor · ' + surfaceFinish(room)
    floor.receiveShadow = true
    slabs.push(
      new T.ExtrudeGeometry(shape, { depth: 0.135, bevelEnabled: false })
        .rotateX(-Math.PI / 2)
        .translate(0, -0.137, 0),
    )
    group.add(floor)
    if (includeCeilings && room.kind !== 'balcony') {
      const roof = new T.Mesh(surface, site.ceiling)
      roof.position.y = room.height
      ceilings.add(roof)
    }
    if (level && roof && room.kind !== 'balcony') {
      // Recess the flat roof below the wall coping. Lower storeys can extend
      // past an upper slab, so cover setbacks while keeping stair shafts open.
      caps.push(
        new T.ShapeGeometry(outline(room, outgoing))
          .rotateX(-Math.PI / 2)
          .translate(0, room.height - 0.02, 0),
      )
    }
    for (const item of room.items || []) {
      if (incoming.has(item.id) || outgoing.has(item.id)) continue
      if (batch) furnish(batch, item, room.height || 2.6)
      else furniture.add(site.fixture(item, room.height))
      if (!site.contact || item.type === 'rug') continue
      shadows.push(
        new T.PlaneGeometry(item.w * 1.58, item.d * 1.58)
          .rotateX(-Math.PI / 2)
          .rotateY((-(item.angle || 0) * Math.PI) / 180)
          .translate(item.x, 0.023, item.y),
      )
    }
  }
  const base = new T.Mesh(mergeGeometries(slabs), site.slab)
  base.castShadow = true
  base.name = 'slab'
  group.add(base)
  if (shadows.length) group.add(new T.Mesh(mergeGeometries(shadows), site.contact))
  const items = batch?.finish()
  if (items) furniture.add(items)
  if (furniture.children.length) {
    furniture.name = 'Furniture'
    group.add(furniture)
  }
  for (const link of level?.stairs || [])
    group.add(stairFlight(link.flight, level.floor.rise ?? level.height))
  if (caps.length) {
    const cover = new T.Mesh(
      mergeGeometries(caps),
      new T.MeshStandardMaterial({ color: '#78827e', side: T.DoubleSide }),
    )
    cover.name = 'roof'
    cover.castShadow = cover.receiveShadow = true
    group.add(cover)
  }
  if (interactive) {
    const low = buildWalls(walls, true)
    low.name = 'cutaway'
    group.add(low)
  }
  const high = buildWalls(walls, false)
  high.name = 'full'
  group.add(high)
  if (!level) {
    ceilings.name = 'ceilings'
    group.add(ceilings)
  }
  return group
}

// Identical storeys share the same geometry and materials, including on disk.
export function buildLevels(model, site, options) {
  const templates = new Map()
  return model.levels.map((level) => {
    const { floor, model: geometry, index, elevation } = level
    const layer =
      templates.get(geometry)?.clone() ??
      buildStorey(floor.rooms, geometry.walls, site, false, { level, ...options })
    if (!templates.has(geometry)) templates.set(geometry, layer)
    layer.position.y = elevation
    layer.name = 'Level ' + String(index + 1).padStart(2, '0')
    return layer
  })
}

export function buildWorld(rooms, walls, extent) {
  const site = createSite(extent)
  const group = buildStorey(rooms, walls, site)
  site.scene.add(group)
  return {
    scene: site.scene,
    show(walk, fullHeight) {
      group.getObjectByName('cutaway').visible = !walk && !fullHeight
      group.getObjectByName('full').visible = walk || fullHeight
      group.getObjectByName('ceilings').visible = walk
      site.ground.visible = !walk
    },
    dispose: site.dispose,
  }
}
