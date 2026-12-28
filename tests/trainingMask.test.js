import test from 'node:test'
import assert from 'node:assert/strict'
import { maskExterior } from '../src/trainingMask.js'

function set() {
  const width = 80,
    height = 50
  const pose = [40, 40, 40, 25, 2, 1, 7, 0, 0, -1, 0, 1, 0, 1, 0, 0]
  const rgba = new Uint8Array(width * height * 4).fill(255)
  const points = []
  for (let y = -10; y <= 10; y += 2)
    for (let x = -15; x <= 15; x += 2) {
      points.push(6, 1 + y / 10, 7 - x / 10, 0.7, 0.14, 0.14, 0.015, 1, 0, 0, 0, 0)
    }
  return { frame: { width, height, pose, rgba }, seed: Float32Array.from(points) }
}
test('An oblique camera keeps the projected wall and suppresses unrelated scenery', () => {
  const { frame, seed } = set()
  const original = seed.slice()
  maskExterior(frame, seed)
  const pixel = (x, y) =>
    Array.from(frame.rgba.slice(4 * (y * frame.width + x), 4 * (y * frame.width + x + 1)))
  assert.deepEqual(pixel(40, 25), [255, 255, 255, 255])
  assert.deepEqual(pixel(4, 8), [14, 21, 22, 255])
  assert.deepEqual(pixel(70, 25), [14, 21, 22, 255])
  assert.ok(frame.rgba.some((x) => x > 22 && x < 255))
  assert.deepEqual(seed, original)
  const retry = set()
  maskExterior(retry.frame, seed)
  assert.deepEqual(retry.frame.rgba, frame.rgba)
})
test('Behind-camera and off-screen seed points cannot form a spurious training target', () => {
  const { frame, seed } = set()
  for (let i = 0; i < seed.length; i += 12) seed[i] = -100
  assert.throws(() => maskExterior(frame, seed), /alignment/)
  for (let i = 0; i < seed.length; i += 12) {
    seed[i] = 6
    seed[i + 2] = 900
  }
  assert.throws(() => maskExterior(set().frame, seed), /alignment/)
})
