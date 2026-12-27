import { MeshStandardMaterial, Scene } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { buildingModel } from './building.js'
import { buildLevels, surfaceFinish } from './sceneWorld.js'
import { finishes } from './finishes.js'
import { furnish, kit } from './furniture.js'
import { addExterior } from './exteriorGeometry.js'

// Keep instances in local coordinates so repeated chairs, desks, etc. refer
// to one mesh in the file. Only a low ceiling can change catalogue geometry.
function fixtureLibrary() {
  const templates = new Map()
  return (item, height) => {
    const { type, w, d, stairUncertain } = item
    // The highest cabinet in furnish() is 2.15 m with 8 cm of clearance.
    const key = JSON.stringify([type, w, d, stairUncertain, Math.min(height, 2.15 + 0.08)])
    if (!templates.has(key)) {
      const batch = kit()
      furnish(batch, { ...item, x: 0, y: 0, angle: 0 }, height)
      const mesh = batch.finish()
      mesh.name = type
      templates.set(key, mesh)
    }
    const mesh = templates.get(key).clone()
    mesh.rotation.y = (-item.angle * Math.PI) / 180
    mesh.position.set(item.x, 0, item.y)
    return mesh
  }
}

function compact(scene) {
  const indexed = new Map()
  let paint
  scene.traverse((node) => {
    if (!node.isMesh) return
    const { geometry, material } = node
    if (material.vertexColors) {
      paint ??= material
      node.material = paint
    }
    // Keep facade UV seams while removing unused coordinates from solid finishes.
    if (!material.map) geometry.deleteAttribute('uv')
    if (!geometry.index) {
      if (!indexed.has(geometry)) indexed.set(geometry, mergeVertices(geometry, Number.EPSILON))
      node.geometry = indexed.get(geometry)
    }
  })
}

// Generate a clean scene, independent of orbit, focus, selected floor or
// exploded spacing. Callers must explicitly supply any permitted exterior images.
export async function exportBuildingGLB(floors, { roof = true, exterior = null } = {}) {
  const model = buildingModel(floors)
  if (!model.levels.length) throw Error('Draw a room before exporting the building.')
  const scene = new Scene()
  scene.name = 'Sitefold'
  const surfaces = new Map()
  const site = {
    slab: new MeshStandardMaterial({ color: '#ae9d88' }),
    fixture: fixtureLibrary(),
    surface(room) {
      const finish = surfaceFinish(room)
      if (!surfaces.has(finish)) {
        const { name, color } = finishes[finish]
        surfaces.set(finish, new MeshStandardMaterial({ name, color, roughness: 0.89 }))
      }
      return surfaces.get(finish)
    },
  }
  let finish
  try {
    const layers = buildLevels(model, site, { roof, interactive: false })
    scene.add(...layers)
    finish = addExterior(model, layers, exterior, { roof })
    if (finish && !(await finish.ready))
      throw Error('One or more exterior images could not be decoded.')
    compact(scene)
    const bytes = await new GLTFExporter().parseAsync(scene, { binary: true })
    return new Blob([bytes], { type: 'model/gltf-binary' })
  } finally {
    finish?.dispose()
    const resources = new Set()
    scene.traverse((node) => {
      if (node.isMesh) {
        resources.add(node.geometry)
        resources.add(node.material)
      }
    })
    resources.forEach((resource) => resource.dispose())
  }
}
