import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { optimizer, fittedCamera, cameraValid, refine } from '../src/splatTraining.js'
import { exampleTraining } from '../src/splatExample.js'
import { createKernel, stride } from '../src/splatKernel.js'
const wasm = await readFile(new URL('../src/gaussian.wasm', import.meta.url))
test('A held-out view improves without being used for optimization, including after checkpoint replay', async () => {
  const sample = exampleTraining()
  const views = Array.from({ length: sample.frames }, (_, i) => sample.frame(i))
  const trainer = await optimizer(wasm, sample)
  const held = views.at(-1)
  const before = trainer.measure(held).mse
  const original = trainer.cloud()
  for (let i = 0; i < 60; i++) trainer.update(views[i % trainer.trainCount])
  const restored = await optimizer(wasm, { ...sample, checkpoint: trainer.save() })
  for (let i = 60; i < sample.steps; i++) {
    const view = views[i % trainer.trainCount]
    trainer.update(view)
    restored.update(view)
  }
  const after = trainer.measure(held).mse
  assert.ok(after < before * 0.82, JSON.stringify({ before, after }))
  assert.ok(trainer.state.splits > 0)
  const learned = trainer.cloud()
  assert.ok(learned.sh.some((v) => Math.abs(v) > 0.001))
  assert.notEqual(original.data[0], learned.data[0])
  assert.deepEqual(restored.cloud(), learned)
  console.log(
    'Independent ray-rendered view, mean squared error',
    before,
    after,
    'splats',
    trainer.state.count,
  )
})
test('Densification preserves peak alpha of a coincident split, prunes invisible splats and respects the cap', async () => {
  const k = await createKernel(wasm, 34, 32)
  for (let i = 0; i < 34; i++) k.params[i * stride + 7] = 1
  k.params[stride + 3] = -6
  const score = new Float64Array(34)
  score[2] = 1
  const result = refine(k, score, 34)
  assert.deepEqual(result, { count: 34, splits: 1, pruned: 1 })
  const a = 1 / (1 + Math.exp(-k.params[33 * stride + 3]))
  assert.ok(Math.abs((1 - a) ** 2 - 0.5) < 1e-10)
})
test('Oriented photo calibration follows scale, yaw, translation and pixel-centred resampling', () => {
  const pose = [100, 100, 49.5, 49.5, 1, 2, -3, 1, 0, 0, 0, 1, 0, 0, 0, 1]
  const transformed = fittedCamera({ pose, width: 100, height: 100 }, 50, 50, [
    [0, 0, 2, 4, 0, 2, 0, 1, -2, 0, 0, 2, 0, 0, 0, 1],
  ])
  assert.deepEqual(transformed, [50, 50, 24.5, 24.5, -2, 5, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0])
  assert.equal(cameraValid([...pose.slice(0, 15), -1]), false)
})
