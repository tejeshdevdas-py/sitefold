import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const oak = '#ba8b5b'
const walnut = '#754e34'
const birch = '#d7b78e'
const linen = '#f8f3e8'
const porcelain = '#f6f7f5'
const metal = '#778688'
const dark = '#253034'
const teal = '#37675a'
const clay = '#c66947'
const tau = 2 * Math.PI

// Transform static parts once, then draw them together with vertex colors.
export function kit() {
  const parts = []
  function local(x, z, angle) {
    const basis = new T.Matrix4().makeRotationY(-angle).setPosition(x, 0, z)
    function add(geometry, color, px, py, pz, rx = 0, ry = 0, rz = 0) {
      if (geometry.index) geometry = geometry.toNonIndexed()
      geometry.deleteAttribute('uv')
      const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz))
      geometry.applyMatrix4(matrix.setPosition(px, py, pz).premultiply(basis))
      const c = new T.Color(color)
      const n = geometry.attributes.position.count
      const colors = new Uint8Array(n * 3)
      const rgb = c.toArray().map((value) => Math.round(value * 255))
      for (let i = 0; i < n; i++) colors.set(rgb, 3 * i)
      geometry.setAttribute('color', new T.BufferAttribute(colors, 3, true))
      parts.push(geometry)
    }
    function box(c, w, h, d, x, y, z, round = 0, ...rotation) {
      if (Math.min(w, h, d) <= 0) return
      const geometry = round
        ? new RoundedBoxGeometry(w, h, d, round < 0.05 ? 1 : 2, round)
        : new T.BoxGeometry(w, h, d)
      add(geometry, c, x, y, z, ...rotation)
    }
    function cylinder(c, r, h, x, y, z, bottom = r) {
      add(new T.CylinderGeometry(r, bottom, h, 24), c, x, y, z)
    }
    function oval(c, w, h, d, x, y, z, ...rotation) {
      add(new T.SphereGeometry(0.5, 14, 10).scale(w, h, d), c, x, y, z, ...rotation)
    }
    return { box, cylinder, oval }
  }
  function finish() {
    if (!parts.length) return null
    const geometry = mergeGeometries(parts)
    parts.length = 0
    const mesh = new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 }),
    )
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  return { local, finish }
}

const sides = [-1, 1]

export function furnish(batch, item, ceiling) {
  const { type, w, d } = item
  const { box, oval, cylinder } = batch.local(item.x, item.y, ((item.angle || 0) * tau) / 360)
  const legs = (h, offsetX, offsetZ, thickness, color = walnut, cx = 0, cz = 0) => {
    for (const i of sides)
      for (const j of sides) {
        box(color, thickness, h, thickness, cx + i * offsetX, h / 2, cz + j * offsetZ)
      }
  }
  function chair(x, z, direction, width, depth) {
    legs(0.45, width * 0.39, depth * 0.36, 0.035, walnut, x, z)
    box(oak, width, 0.055, depth, x, 0.45, z, 0.02)
    box('#a2ac94', width * 0.97, 0.07, depth * 0.9, x, 0.49, z, 0.035)
    box(oak, width, 0.4, 0.05, x, 0.65, z - direction * depth * 0.46, 0.025, -direction * 0.08)
  }
  function vase(x, y, z, scale) {
    const s = scale
    cylinder('#b26e50', 0.169 * s, 0.32 * s, x, y + 0.16 * s, z, 0.128 * s)
    cylinder('#d79a77', 0.182 * s, 0.038 * s, x, y + 0.307 * s, z)
    cylinder('#402f22', 0.153 * s, 0.022 * s, x, y + 0.32 * s, z)
    const leaves = ['#2b6546', '#699058', '#427644', '#7da162', '#245339']
    for (let i = 0; i < 13; i++) {
      const t = i * 2.4
      const tilt = 0.23 + i * 0.081
      const r = 0.236 * s * Math.sin(tilt)
      oval(
        leaves[i % leaves.length],
        s * 0.155,
        s * (0.72 - i * 0.018),
        s * 0.064,
        x + r * Math.cos(t),
        y + s * (0.661 - 0.016 * i),
        z - r * Math.sin(t),
        0,
        t,
        -tilt,
      )
    }
  }
  function books(x, y, z, scale) {
    box(teal, 0.31 * scale, 0.038, 0.22 * scale, x, y + 0.019, z, 0.004)
    box(linen, 0.27 * scale, 0.032, 0.2 * scale, x, y + 0.054, z, 0.004, 0, 0.19)
  }
  function tap(x, y, z) {
    cylinder(metal, 0.016, 0.21, x, y + 0.105, z)
    box(metal, 0.032, 0.032, 0.145, x, y + 0.2, z + 0.06, 0.01)
  }

  switch (type) {
    case 'stairs': {
      // Single-floor previews use a flat inlay until a second level is linked.
      const ink = item.stairUncertain ? clay : teal
      box(walnut, w, 0.024, d, 0, 0.012, 0)
      for (let i = 0; i < 12; i++)
        box(birch, w * 0.078, 0.012, d * 0.96, w * ((i + 0.5) / 12 - 0.5), 0.03, 0)
      box(ink, w * 0.78, 0.006, d * 0.07, 0, 0.039, 0)
      const angle = Math.atan2(0.2 * d, 0.12 * w)
      for (const sign of sides)
        box(
          ink,
          Math.hypot(w * 0.12, d * 0.2),
          0.006,
          d * 0.07,
          w * 0.33,
          0.04,
          sign * d * 0.1,
          0,
          0,
          sign * angle,
        )
      break
    }
    case 'rug':
      box('#b88a69', w, 0.013, d, 0, 0.007, 0)
      box('#e2c6a9', w * 0.96, 0.008, d * 0.955, 0, 0.015, 0)
      for (const i of sides)
        for (const f of [0.39, 0.42]) {
          box('#936754', w * 0.95, 0.004, d * 0.011, 0, 0.021, i * d * f)
        }
      break
    case 'plant':
      vase(0, 0, 0, Math.min(w, d) * 1.33)
      break
    case 'sofa': {
      const seats = Math.min(12, Math.max(1, Math.round(w / 0.82)))
      const cushion = (w * 0.84) / seats
      legs(0.17, w * 0.425, d * 0.37, 0.06)
      box('#627769', w, 0.24, d, 0, 0.24, 0, 0.047)
      for (const i of sides) {
        box('#819887', w * 0.085, 0.48, d, i * w * 0.457, 0.433, 0, 0.05)
      }
      for (let i = 0; i < seats; i++) {
        const x = (i - (seats - 1) / 2) * cushion
        box('#a5b6a2', cushion - 0.008, 0.19, d * 0.78, x, 0.425, d * 0.111, 0.056)
        box('#92a892', cushion - 0.008, 0.59, d * 0.26, x, 0.587, -d * 0.346, 0.061, -0.116)
      }
      for (const i of sides) {
        box(
          i === 1 ? clay : linen,
          Math.min(0.39, w * 0.31),
          0.37,
          0.146,
          w * 0.27 * i,
          0.689,
          -d * 0.078,
          0.069,
          -0.34,
          -i * 0.18,
          i * 0.21,
        )
      }
      break
    }
    case 'bed': {
      const pillows = w > 1.18 ? 2 : 1
      legs(0.2, w * 0.41, d * 0.4, 0.085)
      box(oak, w, 0.26, d, 0, 0.227, 0, 0.027)
      box(walnut, w, 1.04, 0.074, 0, 0.52, -d / 2 + 0.037, 0.027)
      box(linen, w * 0.978, 0.257, d * 0.945, 0, 0.459, d * 0.023, 0.072)
      for (let i = 0; i < pillows; i++) {
        const x = w * ((i + 0.5) / pillows - 0.5)
        box(porcelain, (w * 0.91) / pillows, 0.17, d * 0.196, x, 0.653, -d * 0.322, 0.084, 0.137)
      }
      box('#e2ded1', w, 0.16, d * 0.707, 0, 0.615, d * 0.148, 0.07)
      box('#fcf9f2', w, 0.06, d * 0.107, 0, 0.692, -d * 0.14, 0.03)
      box('#728e86', w * 1.01, 0.065, d * 0.25, 0, 0.712, d * 0.323, 0.03)
      for (const i of sides) box('#b7c8bb', w, 0.009, d * 0.008, 0, 0.746, d * (0.323 + i * 0.092))
      break
    }
    case 'chair':
      chair(0, 0, 1, w, d)
      break
    case 'dining': {
      const count = Math.min(12, Math.max(1, Math.floor(w / 0.64)))
      const seatDepth = Math.min(0.47, d * 0.24)
      for (let i = 0; i < count; i++)
        for (const j of sides) {
          chair(
            w * ((i + 0.5) / count - 0.5),
            (j * (d - seatDepth)) / 2,
            -j,
            Math.min(0.47, (w * 0.77) / count),
            seatDepth,
          )
        }
      legs(0.745, w * 0.446, d * 0.198, 0.071)
      box(oak, w, 0.083, d * 0.556, 0, 0.75, 0, 0.024)
      box('#e3dace', w * 0.93, 0.007, d * 0.154, 0, 0.795, 0)
      vase(0, 0.8, 0, 0.34)
      break
    }
    case 'table':
      legs(0.394, w * 0.388, d * 0.355, 0.047)
      box(birch, w, 0.081, d, 0, 0.412, 0, 0.04)
      books(-w * 0.2, 0.455, 0, Math.min(1, w))
      vase(w * 0.25, 0.454, 0, 0.26)
      break
    case 'desk':
      legs(0.747, w * 0.438, d * 0.393, 0.041, dark)
      box(birch, w, 0.061, d, 0, 0.742, 0, 0.018)
      box(metal, w * 0.33, 0.025, d * 0.342, 0, 0.785, d * 0.106, 0.008)
      box(dark, w * 0.33, 0.27, 0.019, 0, 0.921, -d * 0.1, 0.009, -0.136)
      vase(w * 0.33, 0.776, -d * 0.21, 0.291)
      break
    case 'wardrobe':
    case 'fridge':
    case 'nightstand':
    case 'tv':
    case 'counter':
    case 'sink':
    case 'stove': {
      const h = Math.min(
        ceiling - 0.08,
        { wardrobe: 2.15, fridge: 1.93, nightstand: 0.54, tv: 0.44 }[type] || 0.908,
      )
      const steel = type === 'fridge'
      const timber = ['wardrobe', 'nightstand', 'tv'].includes(type)
      const doors = steel ? 1 : Math.min(24, Math.max(1, Math.round(w / 0.57)))
      const color = steel ? '#bdc6c7' : timber ? birch : '#e1e2d9'
      box(timber ? walnut : metal, 0.93 * w, 0.11, 0.92 * d, 0, 0.055, 0)
      box(timber ? oak : '#aeb7b4', w, h - 0.11, d * 0.946, 0, h / 2 + 0.03, -0.022 * d)
      for (let i = 0; i < doors; i++) {
        const x = w * ((i + 0.5) / doors - 0.5)
        box(color, w / doors - 0.012, h - 0.14, 0.06, x, h / 2 + 0.026, d / 2 - 0.03, 0.005)
        box(timber ? walnut : dark, 0.124, 0.017, 0.026, x, h * 0.716, d / 2 + 0.012)
      }
      box(steel ? color : timber ? oak : porcelain, w, 0.046, d, 0, h - 0.023, 0, 0.009)
      if (type === 'tv') {
        box(dark, w * 0.39, 0.047, d * 0.53, 0, h + 0.024, -d * 0.062, 0.006)
        box(dark, w * 0.792, w * 0.446, 0.056, 0, h + 0.045 + w * 0.223, -d * 0.096, 0.016)
        box('#19242e', w * 0.768, w * 0.422, 0.008, 0, h + 0.045 + w * 0.223, -d * 0.096 + 0.03)
      } else if (type === 'nightstand') {
        cylinder(walnut, 0.069, 0.026, 0, h + 0.013, 0)
        cylinder(metal, 0.015, 0.24, 0, h + 0.12, 0)
        cylinder(linen, 0.098, 0.177, 0, h + 0.249, 0, 0.14)
      } else if (type === 'sink') {
        box(metal, 0.778 * w, 0.032, 0.64 * d, 0, h, 0.064 * d, 0.016)
        box('#bbcccd', 0.705 * w, 0.015, 0.55 * d, 0, h + 0.016, 0.064 * d, 0.007)
        cylinder(dark, 0.027, 0.01, 0, h + 0.024, 0)
        tap(0, h, -d * 0.362)
      } else if (type === 'stove') {
        box(dark, w * 0.905, 0.032, d * 0.884, 0, h + 0.016, 0, 0.015)
        for (const i of sides)
          for (const j of sides) {
            cylinder('#505a5e', Math.min(w, d) * 0.153, 0.016, i * w * 0.207, h + 0.034, j * d * 0.202)
          }
      }
      break
    }
    case 'toilet':
      box(porcelain, w, 0.784, d * 0.25, 0, 0.392, -d * 0.375, 0.046)
      oval(porcelain, w * 0.874, 0.548, d * 0.702, 0, 0.198, d * 0.072)
      oval('#d1d9d9', w * 0.974, 0.112, d * 0.764, 0, 0.436, d * 0.116)
      oval(porcelain, w * 0.978, 0.103, d * 0.764, 0, 0.47, d * 0.116)
      cylinder(metal, 0.038, 0.013, 0, 0.784, -d * 0.387)
      break
    case 'bath':
      box(porcelain, w, 0.558, d, 0, 0.279, 0, 0.09)
      box('#c1d9d9', w * 0.798, 0.072, d * 0.783, 0, 0.526, 0, 0.036)
      tap(0, 0.555, -d * 0.435)
      break
    case 'shower':
      box(porcelain, w, 0.086, d, 0, 0.043, 0, 0.017)
      cylinder(metal, 0.05, 0.013, 0, 0.089, 0)
      cylinder(metal, 0.021, 2.086, 0, 1.043, -d * 0.381)
      box(metal, 0.032, 0.028, d * 0.32, 0, 2.078, -d * 0.227)
      cylinder(metal, 0.113, 0.037, 0, 2.056, -d * 0.09)
      break
    default:
      box(birch, w, 0.548, d, 0, 0.274, 0, 0.024)
  }
}
