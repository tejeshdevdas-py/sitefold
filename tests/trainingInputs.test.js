import test from 'node:test'
import assert from 'node:assert/strict'
import { readTrainingSet, trainingInput, trainingKey } from '../src/trainingInputs.js'
import { exportGaussians, importGaussians } from '../src/twinData.js'

const pose = [36, 35, 15.5, 15.5, 1, 1, 2, 1, 0, 0, 0, 1, 0, 0, 0, 1]
const views = [1, 2, 3].map((x) => ({
  width: 32,
  height: 32,
  pose: [...pose.slice(0, 4), x, ...pose.slice(5)],
}))
const packet = {
  format: 'sitefold-training',
  version: 1,
  views,
  points: [[0, 0, 1, 0.1, 185, 170, 180]],
}
test('Training sets reject unposed, reflected, remote and malformed inputs before image decoding', async () => {
  assert.throws(() => readTrainingSet(packet, 100), /local exterior/)
  assert.throws(
    () => readTrainingSet({ ...packet, views: [views[0], views[0], views[2]] }, 100),
    /different camera/,
  )
  const wrong = structuredClone(packet)
  wrong.views[0].pose[7] = -1
  assert.throws(() => readTrainingSet(wrong, 100), /rotations/)
  assert.throws(
    () => readTrainingSet({ ...packet, points: [[0, 0, 0, 0.1, 255, 255, 256]] }, 100),
    /colors/,
  )
  assert.throws(
    () =>
      readTrainingSet(
        { ...packet, views: views.map((v) => ({ ...v, src: 'https://example.invalid/photo.jpg' })) },
        100,
      ),
    /local exterior/,
  )
  await assert.rejects(trainingInput('file', null, { size: 67108865 }, 'compact'), /64 MB/)
  const key = async (input, preset = 'compact') =>
    trainingKey('file', null, new Blob([JSON.stringify(input)]), preset)
  assert.notEqual(await key(packet), await key(wrong))
  assert.notEqual(await key(packet), await key(packet, 'detail'))
})
test('Directional color survives binary PLY export in standard degree-one order', () => {
  const data = Float32Array.of(0, 0, 1, 0.62, 0.03, 0.05, 0.1, 1, 0, 0, 0, 0x443322)
  const sh = Float32Array.of(-0.12, 0.13, 0.14, -0.17, 0.23, 0.15, 0.1, 0.18, 0.33)
  const buffer = exportGaussians(data, 'ply', sh)
  const body = Buffer.from(buffer).indexOf('end_header\n') + 11
  const row = new DataView(buffer, body)
  const header = Buffer.from(buffer).subarray(0, body).toString()
  const offset = header.split('property float f_rest_0')[0].split('property float ').length - 1
  const first = [-0.13, 0.14, 0.12]
  for (let j = 0; j < 3; j++)
    assert.ok(Math.abs(row.getFloat32((offset + j) * 4, true) * 0.4886025119 - first[j]) < 1e-6)
  const restored = importGaussians(buffer, 'trained.ply')
  assert.ok(restored.sh.every((x, j) => Math.abs(x - sh[j]) < 1e-6))
  assert.equal(importGaussians(exportGaussians(data, 'splat', sh), 'trained.splat').sh, undefined)
  row.setFloat32(offset * 4, NaN, true)
  assert.throws(() => importGaussians(buffer, 'invalid.ply'), /directional/)
})
test('A native camera target and mesh seed use the same project transform and archive ID', async () => {
  const original = globalThis.location
  const originalKit = globalThis.webkit
  try {
    const calls = []
    globalThis.location = { protocol: 'file:' }
    globalThis.webkit = {
      messageHandlers: {
        sitefoldTraining: {
          async postMessage(msg) {
            calls.push(msg)
            if (msg.index === -1) return JSON.stringify(views)
            return JSON.stringify({
              width: 16,
              height: 16,
              rgba: Buffer.alloc(16 * 16 * 4, 200).toString('base64'),
            })
          },
        },
      },
    }
    const { trainingInput } = await import('../src/trainingInputs.js?native')
    const array = (value) => Buffer.from(value.buffer).toString('base64')
    const matrix = [1, 0, 0, 4, 0, 1, 0, 3, 0, 0, 1, 1, 0, 0, 0, 1]
    const fit = [2, 0, 0, 1, 0, 2, 0, 1, 0, 0, 2, 1, 0, 0, 0, 1]
    const mesh = {
      matrix,
      detail: { fit, id: 'archive-a' },
      positions: array(Float32Array.of(1, 1, 7, 3, 1, 7, 1, 3, 7)),
      indices: array(Uint32Array.of(0, 1, 2)),
      uv: array(new Uint16Array(6)),
    }
    const input = await trainingInput('native', mesh, null, 'compact', async () => null)
    assert.equal(input.frames, 3)
    assert.equal(input.seed[2], 8)
    const frame = await input.frame(1)
    assert.deepEqual(frame.pose.slice(0, 7), [18, 17.5, 7.5, 7.5, 9, 6, 6])
    assert.equal(frame.rgba.byteLength, 1024)
    assert.deepEqual(
      calls,
      [-1, 1].map((index) => ({ id: 'archive-a', index, edge: 192 })),
    )
  } finally {
    globalThis.location = original
    globalThis.webkit = originalKit
  }
})
