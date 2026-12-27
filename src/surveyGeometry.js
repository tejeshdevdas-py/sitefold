import * as T from 'three'
import { meshBuffers } from './surveyMesh.js'

// A photo mesh is a continuous surface in survey coordinates. Keep it
// anchored to the stack and omit it when floors are pulled apart.
export function addSurvey(model, layers, data, { roof, onReady, texture }) {
  const { vertices, faces, coords } = meshBuffers(data)
  const original = new T.BufferGeometry()
  original.setAttribute('position', new T.BufferAttribute(vertices, 3))
  original.setIndex(new T.BufferAttribute(faces, 1))
  original.computeVertexNormals()
  const normals = original.attributes.normal.array
  const material = new T.MeshStandardMaterial({
    name: 'Photogrammetry',
    color: 0xcac5bb,
    roughness: 0.93,
    side: T.DoubleSide,
  })
  const root = new T.Group()
  root.name = 'Photogrammetry'
  const transform = new T.Matrix4().set(...data.matrix)
  transform.elements[13] -= model.levels[0].elevation
  root.matrixAutoUpdate = false
  root.matrix.copy(transform)
  layers[0].add(root)
  const sections = [[], []]
  const height = data.bounds[4]
  for (let i = 0; i < faces.length; i += 3) {
    const y =
      (vertices[3 * faces[i] + 1] + vertices[3 * faces[i + 1] + 1] + vertices[3 * faces[i + 2] + 1]) / 3
    sections[Number(y > height - 0.045)].push(i)
  }
  let deck
  for (const [section, triangles] of sections.entries()) {
    if (!triangles.length || (section && !roof)) continue
    const n = triangles.length * 3
    const pos = new Float32Array(n * 3),
      normal = new Float32Array(n * 3),
      uv = new Float32Array(n * 2)
    const indices = new Uint32Array(n),
      used = new Map()
    let count = 0
    for (const t of triangles)
      for (let k = t; k < t + 3; k++) {
        const index = faces[k],
          u = coords[k * 2],
          v = coords[k * 2 + 1]
        const key = data.atlas ? index * 4294967296 + u * 65536 + v : index
        if (!used.has(key)) {
          const id = used.size
          used.set(key, id)
          for (let j = 0; j < 3; j++) {
            pos[id * 3 + j] = vertices[index * 3 + j]
            normal[id * 3 + j] = normals[index * 3 + j]
          }
          uv[id * 2] = u / 65535
          uv[id * 2 + 1] = v / 65535
        }
        indices[count++] = used.get(key)
      }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(pos.slice(0, used.size * 3), 3))
    geo.setAttribute('normal', new T.BufferAttribute(normal.slice(0, used.size * 3), 3))
    if (data.atlas) geo.setAttribute('uv', new T.BufferAttribute(uv.slice(0, used.size * 2), 2))
    geo.setIndex(new T.BufferAttribute(indices, 1))
    const part = new T.Mesh(geo, material)
    part.name = section ? 'Survey roof' : 'Survey exterior'
    part.castShadow = part.receiveShadow = true
    root.add(part)
    if (section) deck = part
  }
  original.dispose()
  let disposed = false,
    map,
    photos = true
  function apply() {
    material.map = photos ? (map ?? null) : null
    material.color.set(material.map ? 0xffffff : 0xcac5bb)
    material.needsUpdate = true
  }
  const ready = data.atlas
    ? texture(data.atlas, 4096).then((image) => {
        if (!image) return false
        if (disposed) image.dispose()
        else {
          map = image
          apply()
          onReady?.()
        }
        return true
      })
    : Promise.resolve(true)
  return {
    ready,
    deck: root,
    show(includePhotos, showRoof, assembled = true) {
      root.visible = assembled
      if (deck) deck.visible = showRoof
      if (photos !== includePhotos) {
        photos = includePhotos
        apply()
      }
    },
    dispose() {
      disposed = true
      map?.dispose()
    },
  }
}
