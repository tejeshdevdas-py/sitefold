import test from 'node:test'
import assert from 'node:assert/strict'
import { Raycaster, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { item, newFloor, room } from '../src/model.js'
import { pt, rect } from '../src/geometry.js'
import { buildingModel } from '../src/building.js'
import { buildLevels } from '../src/sceneWorld.js'
import { exportBuildingGLB } from '../src/buildingExport.js'

// The Three.js writer uses the browser's FileReader for in-memory Blobs.
globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend()
  }
}

function level(height = 2.7, angle = 37) {
  const hall = room('hall', rect(-4, -3, 8, 6))
  hall.height = height
  hall.items.push(item('stairs', 0, 0, angle))
  return newFloor('Private name', [hall])
}

function ray(mesh, x, z, from = 10) {
  mesh.updateWorldMatrix(true, true)
  const down = new Raycaster(new Vector3(x, from, z), new Vector3(0, -1, 0))
  return down.intersectObject(mesh, true)[0]?.point.y
}

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, a + ' != ' + b)

test('one continuous rotated stairwell cuts the upper finishes, slabs and lower covers', () => {
  const model = buildingModel([level(3.1), level(2.6), level()])
  assert.deepEqual(
    model.levels.map((l) => l.stairs.length),
    [1, 1, 0],
  )
  const levels = buildLevels(model, { surface: () => undefined })
  for (const [i, layer] of levels.entries()) {
    const floor = layer.children.find((c) => c.name.startsWith('Floor'))
    const slab = layer.getObjectByName('slab')
    const roof = layer.getObjectByName('roof')
    assert.equal(!!layer.getObjectByName('Stair flight'), i < 2)
    assert.equal(ray(floor, 0, 0) == null, i > 0)
    assert.equal(ray(slab, 0, 0) == null, i > 0)
    assert.equal(ray(roof, 0, 0) == null, i < 2)
    near(ray(floor, 2, 2), model.levels[i].elevation)
    near(ray(slab, 2, 2), model.levels[i].elevation - 0.002)
    assert.equal(layer.getObjectByName('Furniture'), undefined)
    if (i === 2) continue
    const stairs = layer.getObjectByName('Stair flight')
    const { w, angle } = model.levels[i].stairs[0].flight
    const x = (w / 2 - 0.045) * Math.cos(angle),
      z = (w / 2 - 0.045) * Math.sin(angle)
    const base = model.levels[i].elevation
    assert.ok(ray(stairs, -x, -z) > base && ray(stairs, -x, -z) < base + 0.3)
    near(ray(stairs, x, z), model.levels[i + 1].elevation)
  }
})

test('mismatched and non-adjacent markers do not cut holes or create phantom flights', () => {
  const a = level(),
    b = level(),
    c = level()
  c.rooms[0].items[0].x = 0.8
  const model = buildingModel([a, newFloor('Empty'), b, c])
  assert.deepEqual(
    model.levels.map((l) => l.stairs.length),
    [0, 0, 0],
  )
  for (const layer of buildLevels(model, { surface: () => undefined })) {
    assert.ok(layer.getObjectByName('Furniture'))
    assert.ok(ray(layer.getObjectByName('slab'), 0, 0) != null)
  }
})

test('fit checks reject a shaft crossing a concave notch and two overlapping openings', () => {
  const floors = [level(2.7, 0), level(2.7, 0)]
  floors[1].rooms[0].points = [
    pt(-3, -3),
    pt(3, -3),
    pt(3, 3),
    pt(1, 3),
    pt(1, 0),
    pt(0.9, 0),
    pt(0.9, 3),
    pt(-3, 3),
  ]
  assert.equal(buildingModel(floors).levels[0].stairs.length, 0)
  for (const floor of floors) {
    floor.rooms[0].points = rect(-4, -3, 8, 6)
    floor.rooms[0].items.push(item('stairs', 0, 0.5))
  }
  assert.equal(buildingModel(floors).levels[0].stairs.length, 1)
})

test('only identical floor connections can reuse mesh buffers', () => {
  const floors = Array.from({ length: 4 }, () => level())
  const [ground, a, b, top] = buildLevels(buildingModel(floors), { surface: () => undefined })
  const slab = (group) => group.getObjectByName('slab').geometry
  assert.notEqual(slab(ground), slab(a))
  assert.equal(slab(a), slab(b))
  assert.notEqual(slab(top), slab(b))
})

test('binary glTF opens as a complete metre-scale building with no field records or external assets', async () => {
  const a = level(3.1),
    b = level(2.8)
  const r = a.rooms[0]
  r.items.push(item('desk', -2, 1.8))
  r.notes = [{ text: 'Private note', photo: 'Private photo' }]
  r.openings = [
    { type: 'window', edge: 0, t: 0.5, width: 1.2 },
    { type: 'door', edge: 2, t: 0.5, width: 0.9 },
  ]
  a.underlay = { src: 'Private image' }
  const blob = await exportBuildingGLB([a, b])
  assert.equal(blob.type, 'model/gltf-binary')
  const bytes = await blob.arrayBuffer()
  const header = new DataView(bytes)
  assert.equal(header.getUint32(0, true), 0x46546c67)
  assert.equal(header.getUint32(4, true), 2)
  assert.equal(header.getUint32(8, true), bytes.byteLength)
  const json = new TextDecoder().decode(new Uint8Array(bytes, 20, header.getUint32(12, true)))
  assert.doesNotMatch(json, /Private|"uri"|cutaway/i)
  assert.ok(!json.includes(a.id))
  const { scene } = await new GLTFLoader().parseAsync(bytes, '')
  assert.equal(scene.children.length, 2)
  const [ground, upper] = scene.children
  near(ground.position.y, 0)
  near(upper.position.y, 3.1)
  assert.ok(ground.getObjectByName('Windows'))
  assert.ok(ground.getObjectByName('Furniture'))
  assert.ok(ground.getObjectByName('Stair_flight'))
  near(ray(scene, 0, 0), 5.88)
  scene.traverse((node) => {
    if (node.isMesh) {
      assert.ok(node.geometry.attributes.position.array.every(Number.isFinite))
      assert.ok(node.geometry.attributes.normal.array.every(Number.isFinite))
      assert.equal(node.material.map, null)
    }
  })
})

test('a roofless GLB preserves the balcony and leaves the stair flight visible through the upper slab', async () => {
  await assert.rejects(exportBuildingGLB([newFloor('Empty')]), /Draw a room/)
  const upper = level()
  upper.rooms.push(room('balcony', rect(4, -2, 1, 4)))
  const blob = await exportBuildingGLB([level(), upper], { roof: false })
  const { scene } = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
  assert.equal(scene.getObjectByName('roof'), undefined)
  near(ray(scene, 4.5, 0), 2.7)
  assert.ok(ray(scene, 0, 0) > 1 && ray(scene, 0, 0) < 2)
})

test('GLB reuses indexed furniture across floors and retains each rotation, size, colour and placement', async () => {
  const a = level(3.1),
    b = level(2.6)
  a.rooms[0].items.push(item('desk', -2, 1, 0))
  b.rooms[0].items.push(item('desk', 2, -1, 90), item('desk', -2, 1, 0, 2.2, 0.72))
  const blob = await exportBuildingGLB([a, b])
  const { scene } = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
  const [ground, upper] = scene.children.map((layer) =>
    layer.children.find((c) => c.name.startsWith('Furniture')),
  )
  const [desk] = ground.children
  const [turned, wide] = upper.children
  assert.equal(turned.geometry, desk.geometry)
  assert.notEqual(wide.geometry, desk.geometry)
  assert.ok(desk.geometry.index.count > desk.geometry.attributes.position.count)
  assert.ok(desk.geometry.attributes.color.normalized)
  const right = turned.localToWorld(new Vector3(1, 0, 0))
  near(right.x, 2)
  near(right.y, 3.1)
  near(right.z, 0)
})
