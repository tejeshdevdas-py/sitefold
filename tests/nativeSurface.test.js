import test from 'node:test'
import assert from 'node:assert/strict'
import { collectPhotoMesh } from '../src/native.js'
import { cropSurface, unpackReconstruction } from '../src/nativeSurface.js'
import { canAutoMerge } from '../src/onDevice.js'

function exchange(length, pull) {
  const calls = []
  return {
    calls,
    sitefoldPhotos: { postMessage: async () => (length === null ? null : { token: 'model', length }) },
    sitefoldPhotoRead: {
      postMessage: async (request) => {
        calls.push(request)
        if (!request.discard) return pull(request.offset)
      },
    },
  }
}

test('the native bridge respects UTF-8 byte boundaries and stops after the last chunk', async () => {
  const data = Buffer.from('Aé😀')
  const bridge = exchange(data.length, (offset) => data.subarray(offset, offset + 2).toString('base64'))
  const status = []
  const result = await collectPhotoMesh(bridge, new AbortController().signal, (s) => status.push(s))
  assert.equal(new TextDecoder().decode(result), 'Aé😀')
  assert.deepEqual(
    bridge.calls.map((c) => c.offset),
    [0, 2, 4, 6],
  )
  assert.match(status.at(-1), /100%$/)
})

test('incomplete and oversized native transfers release the model', async () => {
  for (const [size, chunk] of [
    [0, ''],
    [30 * 1024 ** 2 + 1, ''],
    [4, ''],
    [2, 'AAAA'],
    [9, '*invalid*'],
    [10, 'A'.repeat(512 * 1024 + 4)],
  ]) {
    const bridge = exchange(size, () => chunk)
    await assert.rejects(collectPhotoMesh(bridge, new AbortController().signal, () => {}))
    assert.deepEqual(bridge.calls.at(-1), { token: 'model', discard: true })
  }
})

test('user cancellation before or during a transfer leaves no outstanding reads', async () => {
  const controller = new AbortController()
  const cancel = exchange(null)
  assert.equal(await collectPhotoMesh(cancel, controller.signal, () => {}), null)
  assert.deepEqual(cancel.calls, [])
  const bridge = exchange(8, () => 'AAAA')
  await assert.rejects(
    collectPhotoMesh(bridge, controller.signal, () => controller.abort()),
    { name: 'AbortError' },
  )
  assert.deepEqual(bridge.calls, [
    { token: 'model', offset: 0 },
    { token: 'model', discard: true },
  ])
})

test('native model checks photos, indices, atlas and warning boundaries before fitting', () => {
  const encode = (arr) => Buffer.from(arr.buffer).toString('base64')
  const model = {
    photos: 6,
    skipped: 3,
    warnings: ['Check windows.'],
    positions: encode(Float32Array.of(0, 0, 0, 1, 1, 0, 0, 1, 0)),
    indices: encode(Uint32Array.of(0, 1, 2)),
    uv: encode(new Uint16Array(6)),
    atlas:
      'data:image/jpeg;base64,' +
      Buffer.from([255, 216, 255, 192, 0, 11, 8, 2, 0, 2, 0, 1, 1, 17, 0, 255, 217]).toString('base64'),
  }
  const parse = (changes) => unpackReconstruction(Buffer.from(JSON.stringify({ ...model, ...changes })))
  assert.deepEqual([...parse({}).faces], [0, 1, 2])
  for (const invalid of [
    { photos: 5 },
    { photos: 121 },
    { skipped: 4 },
    { skipped: -1 },
    { photos: 6.5 },
    { indices: encode(Uint32Array.of(3, 1, 2)) },
    { warnings: ['x'.repeat(501)] },
    { atlas: 'file:///texture.jpg' },
  ])
    assert.throws(() => parse(invalid))
})

test('crop preserves UVs across seams, removes ground, distant and underground triangles', () => {
  const vertices = Float32Array.of(1, 0, 1, 1, 2, 1, 2, 1, 1, 2, 0, 2, 3, 0, 1, 44, 2, 1, 1, -1, 1)
  const faces = Uint32Array.of(0, 3, 4, 2, 1, 0, 0, 5, 1, 1, 3, 2, 2, 1, 6)
  const uv = Uint16Array.from({ length: 30 }, (_, i) => i)
  const bounds = [0, 0, 4, 4, 3]
  const cut = cropSurface(vertices, faces, uv, bounds)
  assert.deepEqual([...cut.faces], [0, 1, 2, 1, 3, 0])
  assert.deepEqual([...cut.coords], [6, 7, 8, 9, 10, 11, 18, 19, 20, 21, 22, 23])
  assert.deepEqual([...cut.vertices], [2, 1, 1, 1, 2, 1, 1, 0, 1, 2, 0, 2])
  assert.throws(() => cropSurface(vertices, faces.subarray(0, 3), uv, bounds), /No exterior/)
})

test('automatic application requires an unambiguous high-confidence native fit', () => {
  const stats = { source: 'realitykit', confidence: 0.8, residual: 0.1 }
  const fit = { stats, warnings: [], alternatives: [] }
  assert.ok(canAutoMerge(fit))
  const detailed = { ...fit, stats: { ...stats, source: 'sitefold' } }
  assert.equal(canAutoMerge(detailed), false)
  for (const compact of [false, true])
    assert.ok(canAutoMerge({ ...detailed, detail: { compact, reprojection: 0.53 } }))
  for (const overrides of [{ source: 'desktop' }, { confidence: 0.799 }, { residual: 0.101 }])
    assert.equal(canAutoMerge({ ...fit, stats: { ...stats, ...overrides } }), false)
  assert.equal(canAutoMerge({ ...fit, warnings: ['Check coverage.'] }), false)
  assert.equal(canAutoMerge({ ...fit, alternatives: [[1]] }), false)
})
