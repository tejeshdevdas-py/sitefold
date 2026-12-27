import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { furnish, kit } from './furniture.js'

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

function flooring(tiled) {
  const texture = canvasTexture(512, (ctx, size) => {
    let seed = 127
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    ctx.fillStyle = tiled ? '#a4a69e' : '#977456'
    ctx.fillRect(0, 0, size, size)
    const n = tiled ? 4 : 12
    const width = tiled ? size / n : size / 2
    const height = size / n
    for (let i = 0; i < n; i++) {
      const offset = tiled ? 0 : ((i % 3) * width) / 3
      for (let j = -1; j < size / width; j++) {
        const x = offset + j * width
        const y = i * height
        ctx.fillStyle = tiled ? '#d9d9d4' : '#dcbb92'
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
  if (mesh) root.add(mesh)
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
    root.add(new T.Mesh(mergeGeometries(panes), glass))
  }
  return root
}

export function buildWorld(rooms, walls, extent) {
  const scene = new T.Scene()
  const { cx, cy, w, d } = extent
  const diameter = Math.max(4, Math.hypot(w, d))
  const sun = new T.DirectionalLight('#fff0d9', 2.25)
  sun.position.set(cx - diameter * 0.43, diameter, cy + diameter * 0.52)
  sun.target.position.set(cx, 0, cy)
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
  const wood = flooring(false)
  const tile = flooring(true)
  const occlusion = canvasTexture(128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, '#26160d66')
    gradient.addColorStop(0.51, '#26160d48')
    gradient.addColorStop(1, '#26160d00')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
  })
  const contact = new T.MeshBasicMaterial({ map: occlusion, transparent: true, depthWrite: false })
  const shadows = []
  const slabs = []
  const ceiling = new T.MeshStandardMaterial({ color: '#fffffc', side: T.BackSide })
  const ceilings = new T.Group()
  const furniture = kit()
  for (const room of rooms) {
    const shape = new T.Shape(room.points.map((p) => new T.Vector2(p.x, -p.y)))
    const surface = new T.ShapeGeometry(shape).rotateX(-Math.PI / 2)
    const isTile = ['bathroom', 'kitchen', 'laundry', 'balcony'].includes(room.kind)
    const tint = new T.Color(room.color || '#ffffff').lerp(new T.Color('#ffffff'), isTile ? 0.38 : 0.74)
    const material = new T.MeshStandardMaterial({
      map: isTile ? tile : wood,
      color: tint,
      roughness: 0.89,
    })
    const floor = new T.Mesh(surface, material)
    floor.receiveShadow = true
    slabs.push(
      new T.ExtrudeGeometry(shape, { depth: 0.135, bevelEnabled: false })
        .rotateX(-Math.PI / 2)
        .translate(0, -0.137, 0),
    )
    scene.add(floor)
    if (room.kind !== 'balcony') {
      const roof = new T.Mesh(surface, ceiling)
      roof.position.y = room.height
      ceilings.add(roof)
    }
    for (const item of room.items || []) {
      furnish(furniture, item, room.height || 2.6)
      if (item.type === 'rug') continue
      shadows.push(
        new T.PlaneGeometry(item.w * 1.58, item.d * 1.58)
          .rotateX(-Math.PI / 2)
          .rotateY((-(item.angle || 0) * Math.PI) / 180)
          .translate(item.x, 0.023, item.y),
      )
    }
  }
  const base = new T.Mesh(mergeGeometries(slabs), new T.MeshStandardMaterial({ color: '#ae9d88' }))
  base.castShadow = true
  scene.add(base)
  if (shadows.length) scene.add(new T.Mesh(mergeGeometries(shadows), contact))
  const items = furniture.finish()
  if (items) scene.add(items)
  const low = buildWalls(walls, true)
  const high = buildWalls(walls, false)
  scene.add(low, high, ceilings)

  return {
    scene,
    show(walk, fullHeight) {
      low.visible = !walk && !fullHeight
      high.visible = !low.visible
      ceilings.visible = walk
      ground.visible = !walk
    },
    dispose() {
      const resources = new Set([wood, tile, occlusion, sun.shadow])
      scene.traverse((node) => {
        if (node.geometry) resources.add(node.geometry)
        if (node.material) resources.add(node.material)
      })
      resources.forEach((resource) => resource.dispose())
    },
  }
}
