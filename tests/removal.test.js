import assert from 'node:assert/strict'
import test from 'node:test'
import { uniformFixture, roomFixture } from '../scripts/removalFixture.mjs'
import {
  composeRemovalMask,
  decodeRemovalRegions,
  detectRemoval,
  reviewRegions,
} from '../src/removalMask.js'
import { fillRemoval } from '../src/removalFill.js'

test('finds two furnishing silhouettes, preserves door and window, and reconstructs the room', () => {
  const image = roomFixture(),
    background = roomFixture(false)
  const { width, height } = image
  const regions = reviewRegions([], detectRemoval(image))
  const furniture = regions.filter(({ kind }) => kind === 'candidate')
  const openings = regions.filter(({ kind }) => kind === 'opening')
  assert.equal(furniture.length, 2)
  assert.deepEqual(openings.map(({ name }) => name).sort(), ['Possible door', 'Possible window'])
  const { mask, protectedMask, area } = composeRemovalMask(
    width,
    height,
    regions,
    regions.map(({ id }) => id),
    [],
  )
  let recall = 0,
    expectedArea = 0,
    originalError = 0,
    reconstructedError = 0
  const output = fillRemoval(image, mask)
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i])
      assert.deepEqual(output.data.subarray(4 * i, 4 * i + 4), image.data.subarray(4 * i, 4 * i + 4))
    if (!image.expected[i]) continue
    expectedArea++
    recall += mask[i]
    for (let c = 0; c < 3; c++) {
      const p = i * 4 + c
      originalError += Math.abs(image.data[p] - background.data[p])
      reconstructedError += Math.abs(output.data[p] - background.data[p])
    }
  }
  assert.ok(recall / expectedArea > 0.97, 'furniture recall')
  assert.ok(recall / area > 0.76, 'furniture-mask precision')
  assert.ok(reconstructedError / originalError < 0.22, 'background improvement')
  for (const i of [60 * width + 85, 80 * width + 240]) {
    assert.equal(protectedMask[i], 1)
    assert.equal(mask[i], 0)
  }
})

test('independent RGB noise preserves opening protection and useful foreground masks', () => {
  const { width, height, data, expected } = roomFixture()
  let state = 0x712469
  for (let i = 0; i < data.length; i++) {
    if (i % 4 === 3) continue
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    data[i] += (state / 2 ** 32 - 0.5) * 24
  }
  const regions = reviewRegions([], detectRemoval({ width, height, data }))
  const { mask, protectedMask, area } = composeRemovalMask(
    width,
    height,
    regions,
    regions.map(({ id }) => id),
    [],
  )
  let detected = 0,
    furniture = 0
  for (let i = 0; i < expected.length; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    if ((x >= 58 && x <= 112 && y >= 28 && y <= 83) || (x >= 224 && x <= 267 && y >= 26 && y <= 151)) {
      assert.equal(protectedMask[i], 1, 'opening protection')
      assert.equal(mask[i], 0, 'removal excludes openings')
    }
    furniture += expected[i]
    detected += expected[i] * mask[i]
  }
  assert.ok(detected / furniture > 0.95, 'furniture recall under independent color noise')
  assert.ok(detected / area > 0.78, 'furniture-mask precision under independent color noise')
})

test('manual strokes recover a missed object and can restore part of the mask', () => {
  const image = uniformFixture()
  const { width, height } = image
  assert.deepEqual(detectRemoval(image), [])
  const brush = [
    {
      mode: 'add',
      points: [
        [0.1, 0.5],
        [0.9, 0.5],
      ],
      radius: 0.065,
    },
    { mode: 'restore', points: [[0.49, 0.49]], radius: 0.046 },
  ]
  const { mask, area } = composeRemovalMask(width, height, [], [], brush)
  assert.ok(area > width * 6)
  assert.equal(mask[31 * width + 12], 1)
  assert.equal(mask[31 * width + 40], 0)
  assert.deepEqual(fillRemoval(image, mask), { width, height, data: image.data })
  assert.throws(() => fillRemoval(image, new Uint8Array(width * height)), /Select or brush/)
  assert.throws(() => fillRemoval(image, new Uint8Array(width * height).fill(1)), /28%/)
})

test('Vision mask parser validates bounds and reconciles overlapping detections', () => {
  const models = decodeRemovalRegions({
    width: 7,
    height: 7,
    regions: [
      { kind: 'unspecified', name: 'Unknown', runs: [24, 4] },
      { kind: 'opening', name: 'Window', runs: [6, 2] },
    ],
  })
  const browser = [
    { ...models[0], kind: 'candidate' },
    { ...models[1], kind: 'opening' },
  ]
  const regions = reviewRegions(models, browser)
  assert.deepEqual(
    regions.map(({ kind, name }) => [kind, name]),
    [
      ['candidate', 'Object 1'],
      ['opening', 'Window'],
    ],
  )
  const drawing = [{ mode: 'add', points: [[0.95, 0.08]], radius: 0.3 }]
  const { mask, protectedMask } = composeRemovalMask(7, 7, regions, [0, 1], drawing)
  assert.equal(mask[6], 0)
  assert.equal(protectedMask[6], 1)
  assert.equal(mask[24], 1)
  for (const runs of [
    [0, 3, 2, 1],
    [1, 49],
    [3, 0],
    [1, 2, 3],
    [-1, 2],
  ]) {
    assert.throws(
      () =>
        decodeRemovalRegions({
          width: 7,
          height: 7,
          regions: [{ kind: 'unspecified', name: 'Unknown', runs }],
        }),
      /Invalid on-device mask bounds|Could not read the on-device region/,
    )
  }
})
