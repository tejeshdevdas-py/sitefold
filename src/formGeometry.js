import {
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  ShapeUtils,
  Vector2,
} from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { edges } from './geometry.js'
import { circularArc, FORM_NAMES, stairSite, wallFrame } from './formPlan.js'

const triangle = (buffer, a, b, c) => buffer.push(...a, ...b, ...c)

function quad(buffer, a, b, c, d) {
  triangle(buffer, a, b, c)
  triangle(buffer, a, c, d)
}

function surfaceMesh(positions) {
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3))
  mesh.computeVertexNormals()
  return mesh
}

function loft(sections) {
  const positions = []
  const first = sections[0]
  const last = sections.at(-1)
  quad(positions, first[3], first[2], first[1], first[0])
  quad(positions, last[0], last[1], last[2], last[3])
  for (let i = 1; i < sections.length; i++) {
    for (let j = 0; j < 4; j++) {
      const k = (j + 1) % 4
      quad(positions, sections[i - 1][j], sections[i - 1][k], sections[i][k], sections[i][j])
    }
  }
  return surfaceMesh(positions)
}

function part(group, geometry, material, name) {
  const mesh = new Mesh(geometry, material)
  mesh.name = name
  group.add(mesh)
  return mesh
}

function measurement(value, min, max, message) {
  if (!Number.isFinite(value) || value < min || value > max) throw Error(message)
  return value
}

const paint = (color) => new MeshStandardMaterial({ color, roughness: 0.68, metalness: 0.05 })

function arcWall(room, settings, group) {
  const { edge, direction } = settings
  const wall = wallFrame(room, edge)
  const rise = measurement(
    settings.rise,
    0.002,
    wall.length * 0.45,
    'Set the bow to 0.2 cm or more and at most 45% of the wall span.',
  )
  const thickness = measurement(
    settings.thickness,
    0.01,
    Math.min(1, wall.length),
    'Set the wall thickness between 1 cm and the wall span, up to 1 m.',
  )
  if (!['outward', 'inward'].includes(direction)) throw Error('Select a bow direction.')
  const side = direction === 'outward' ? 1 : -1
  const arc = circularArc(wall.length, rise)
  const count = Math.max(12, Math.ceil(arc.segments(0.0025) / 2) * 2)
  const sections = Array.from({ length: count + 1 }, (_, step) => {
    const { x, y, angle } = arc.at(step / count)
    return [
      [-1, 0],
      [1, 0],
      [1, room.height],
      [-1, room.height],
    ].map(([face, height]) => {
      const offset = (face * thickness) / 2
      const p = wall.at(x + offset * side * Math.sin(angle), y * side + offset * Math.cos(angle))
      return [p.x, height, p.y]
    })
  })
  part(group, loft(sections), paint('#d48a63'), 'Circular wall')
  return [
    ['Wall span', wall.length],
    ['Arc radius', arc.radius],
    ['Arc length', arc.length],
    ['Room height', room.height],
  ]
}

function archedOpening(room, settings, group) {
  const { edge, width, position, sill, jamb, rise } = settings
  const wall = wallFrame(room, edge)
  const thickness = measurement(
    settings.thickness,
    0.01,
    Math.min(1, wall.length),
    'Set the wall thickness between 1 cm and the wall span, up to 1 m.',
  )
  measurement(position, 0, 100, 'Place the opening between 0% and 100% along the wall.')
  measurement(width, 0.05, wall.length, 'Set an opening width that fits within the selected wall.')
  measurement(sill, 0, room.height, 'Set the sill between the floor and measured ceiling.')
  measurement(jamb, 0.01, room.height, 'Set a straight jamb height of at least 1 cm.')
  measurement(
    rise,
    0.002,
    width / 2,
    'Set the arch rise to 0.2 cm or more and at most half the opening width.',
  )
  const start = (wall.length * position) / 100 - width / 2
  const end = start + width
  const crown = sill + jamb + rise
  if (start < 0.02 || end > wall.length - 0.02 || crown > room.height - 0.02)
    throw Error('Leave at least 2 cm of wall at both sides and above the arch.')
  const arc = circularArc(width, rise)
  const count = Math.max(20, arc.segments(0.0015))
  const profile = Array.from({ length: count + 1 }, (_, step) => {
    const p = arc.at(step / count)
    return new Vector2(start + p.x, sill + jamb + p.y)
  })
  const lower = [new Vector2(0, 0)]
  if (sill === 0) lower.push(new Vector2(start, 0), ...profile, new Vector2(end, 0))
  const outline = new Shape([
    ...lower,
    new Vector2(wall.length, 0),
    new Vector2(wall.length, room.height),
    new Vector2(0, room.height),
  ])
  if (sill > 0)
    outline.holes.push(new Path([new Vector2(start, sill), ...profile, new Vector2(end, sill)]))
  const geometry = new ExtrudeGeometry(outline, { depth: thickness, bevelEnabled: false })
  geometry.translate(0, 0, -thickness / 2)
  geometry.rotateY(-Math.atan2(wall.dy, wall.dx))
  geometry.translate(wall.a.x, 0, wall.a.y)
  part(group, geometry, paint('#d48a63'), 'Wall with circular opening')
  return [
    ['Opening width', width],
    ['Spring line', sill + jamb],
    ['Crown height', crown],
    ['Arch radius', arc.radius],
  ]
}

function clipPolygon(points, limit, keepAbove) {
  const clipped = []
  const onSide = (point) => (keepAbove ? point.u >= limit : point.u <= limit)
  for (const [a, b] of edges(points)) {
    const keepA = onSide(a)
    const keepB = onSide(b)
    if (keepA) clipped.push(a)
    if (keepA === keepB) continue
    const t = (limit - a.u) / (b.u - a.u)
    if (t <= 0 || t >= 1) continue
    clipped.push({ u: limit, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  }
  return clipped
}

function barrelVault(room, settings, group) {
  const wall = wallFrame(room, settings.edge)
  const plan = room.points.map((p) => ({
    ...p,
    u: (p.x - wall.a.x) * -wall.dy + (p.y - wall.a.y) * wall.dx,
  }))
  const min = Math.min(...plan.map((p) => p.u))
  const max = Math.max(...plan.map((p) => p.u))
  const span = max - min
  const rise = measurement(
    settings.rise,
    0.002,
    span / 2,
    'Set the vault rise to 0.2 cm or more and at most half the room span.',
  )
  const thickness = measurement(settings.thickness, 0.01, 1, 'Set a shell thickness from 1 cm to 1 m.')
  const arc = circularArc(span, rise)
  const crown = (min + max) / 2
  const height = ({ u }) => {
    const distance = Math.min(span / 2, Math.abs(u - crown))
    const offset =
      distance ** 2 / (arc.radius + Math.sqrt(Math.max(0, arc.radius ** 2 - distance ** 2)))
    return room.height + Math.max(0, rise - offset)
  }
  const point = (p, top = false) => [p.x, height(p) + (top ? thickness : 0), p.y]
  const count = Math.max(24, Math.ceil(arc.segments(0.003) / 2) * 2)
  const cuts = Array.from({ length: count + 1 }, (_, i) => min + arc.at(i / count).x)
  const positions = []
  const faces = ShapeUtils.triangulateShape(
    plan.map((p) => new Vector2(p.x, p.y)),
    [],
  )
  for (const face of faces) {
    const base = face.map((index) => plan[index])
    for (let i = 0; i < count; i++) {
      const patch = clipPolygon(clipPolygon(base, cuts[i], true), cuts[i + 1], false)
      for (let j = 1; j < patch.length - 1; j++) {
        const [a, b, c] = [patch[0], patch[j], patch[j + 1]]
        const turn = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        if (Math.abs(turn) < 1e-10) continue
        const ordered = turn > 0 ? [a, b, c] : [a, c, b]
        triangle(positions, ...ordered.map((p) => point(p)))
        triangle(positions, point(ordered[2], true), point(ordered[1], true), point(ordered[0], true))
      }
    }
  }
  for (const [a, b] of edges(plan)) {
    const splits = cuts
      .map((u) => (u - a.u) / (b.u - a.u))
      .filter((t) => t > 1e-8 && t < 1 - 1e-8)
      .sort((a, b) => a - b)
    const sides = [
      a,
      ...splits.map((t) => ({
        u: a.u + (b.u - a.u) * t,
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      })),
      b,
    ]
    for (let i = 1; i < sides.length; i++) {
      const [m, n] = [sides[i - 1], sides[i]]
      quad(positions, point(n), point(m), point(m, true), point(n, true))
    }
  }
  part(group, surfaceMesh(positions), paint('#90b4aa'), 'Barrel vault shell')
  return [
    ['Clear span', span],
    ['Spring height', room.height],
    ['Crown height', room.height + rise],
    ['Vault radius', arc.radius],
  ]
}

function spiralStair(room, settings, group, site) {
  const { steps, sweep, direction } = settings
  const diameter = measurement(
    settings.diameter,
    0.38,
    site.diameter + 1e-9,
    'Set a stair diameter that fits inside the measured room. At least 38 cm is required.',
  )
  const height = measurement(settings.height, 0.3, 25, 'Set a stair rise from 0.3 to 25 m.')
  if (!Number.isInteger(steps) || steps < 3 || steps > 48) throw Error('Use 3 to 48 whole steps.')
  measurement(sweep, 45, 540, 'Use a total turn from 45° to 540°.')
  if (sweep / steps > 120) throw Error('Add steps or reduce the turn to at most 120° per tread.')
  measurement(settings.start, 0, 360, 'Set the starting angle from 0° to 360°.')
  if (!['clockwise', 'counterclockwise'].includes(direction)) throw Error('Select a stair direction.')
  const radius = diameter / 2
  const postRadius = Math.min(0.08, radius * 0.22)
  const riser = height / steps
  const thickness = Math.min(0.07, riser * 0.48)
  const turn = ((direction === 'clockwise' ? 1 : -1) * sweep * Math.PI) / 180
  const start = (settings.start * Math.PI) / 180
  const wood = paint('#cc925e')
  const post = part(
    group,
    new CylinderGeometry(postRadius, postRadius, height, 24),
    paint('#46615d'),
    'Center post',
  )
  post.position.set(site.x, height / 2, site.y)

  for (let i = 0; i < steps; i++) {
    const top = (i + 1) * riser
    const low = top - thickness
    const count = Math.max(4, Math.ceil(sweep / steps / 5))
    const sections = Array.from({ length: count + 1 }, (_, j) => {
      const index = direction === 'clockwise' ? j : count - j
      const angle = start + (turn * (i + index / count)) / steps
      return [
        [postRadius * 0.93, low],
        [radius, low],
        [radius, top],
        [postRadius * 0.93, top],
      ].map(([offset, y]) => [site.x + Math.cos(angle) * offset, y, site.y + Math.sin(angle) * offset])
    })
    part(group, loft(sections), wood, 'Tread ' + (i + 1))
  }
  return [
    ['Stair diameter', diameter],
    ['Total rise', height],
    ['Riser height', riser],
    ['Outer tread depth', (radius * Math.abs(turn)) / steps],
  ]
}

const builders = { arc: arcWall, arch: archedOpening, vault: barrelVault, spiral: spiralStair }

export function buildForm(room, kind, settings, site = kind === 'spiral' ? stairSite(room) : null) {
  if (!Object.hasOwn(builders, kind)) throw Error('Choose a form.')
  const group = new Group()
  group.name = 'Sitefold ' + FORM_NAMES[kind]
  try {
    const metrics = builders[kind](room, settings, group, site)
    group.userData = { units: 'meters', room: room.name, form: kind, parameters: { ...settings } }
    return { group, metrics }
  } catch (error) {
    disposeForm(group)
    throw error
  }
}

export function disposeForm(group) {
  const resources = new Set()
  group.traverse((object) => {
    if (!object.isMesh) return
    resources.add(object.geometry)
    resources.add(object.material)
  })
  resources.forEach((value) => value.dispose())
}

export async function exportFormGLB(group) {
  const bytes = await new GLTFExporter().parseAsync(group.clone(), { binary: true })
  return new Blob([bytes], { type: 'model/gltf-binary' })
}
