import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createKernel, stride } from '../src/splatKernel.js'
const wasm = await readFile(new URL('../src/gaussian.wasm', import.meta.url))
const pose = [36, 35, 11.37, 12.16, 0.19, -0.12, -3, 1, 0, 0, 0, 1, 0, 0, 0, 1]
const image = { width: 24, height: 24, rgba: new Uint8Array(24 * 24 * 4).fill(168), pose }
const seed = [
  0.11, 0.22, 0.52, 0.45, -1.23, -1.73, -1.46, 0.86, 0.27, 0.39, 0.2, 0.6, 0.35, 0.3, 0.11, 0.08, 0.04,
  0.05, -0.13, 0.14, 0.12, 0.02, -0.08,
]

test('Every 3DGS gradient agrees with central differences through overlapping splats', async () => {
  const k = await createKernel(wasm, 2, 576)
  k.params.set(seed)
  k.params.set(seed, stride)
  k.params[stride + 2] += 0.46
  k.params[stride + 12] = 0.82
  k.frame(2, image, true)
  const h = 1e-6
  for (let j = 0; j < 2 * stride; j++) {
    const v = k.params[j]
    k.params[j] = v + h
    const a = k.frame(2, image)
    k.params[j] = v - h
    const b = k.frame(2, image)
    k.params[j] = v
    const measured = (a - b) / (2 * h)
    assert.ok(
      Math.abs(k.gradient[j] - measured) < 1e-8 + 1e-4 * Math.abs(measured),
      j + ' analytic ' + k.gradient[j] + ' numeric ' + measured,
    )
  }
})
test('Masked pixels do not contribute and invalid memory requests are rejected', async () => {
  const k = await createKernel(wasm, 1, 576)
  k.params.set(seed)
  const view = { ...image, rgba: new Uint8Array(image.rgba) }
  view.rgba[3] = 0
  const loss = k.frame(1, view)
  view.rgba[0] = 255
  assert.equal(loss, k.frame(1, view))
  assert.throws(() => k.frame(2, view))
  await assert.rejects(createKernel(wasm, 90000, 1))
})
