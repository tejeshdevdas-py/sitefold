import { roomFixture } from './removalFixture.mjs'
import { detectRemoval, reviewRegions, composeRemovalMask } from '../src/removalMask.js'
import { fillRemoval } from '../src/removalFill.js'
const orig = roomFixture(),
  bg = roomFixture(false)
let seed = 47
const noise = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32 - 0.5
}
for (const contrast of [1, 0.75, 0.5, 0.25, 0.125]) {
  const totals = {
    trials: 0,
    expected: 0,
    selected: 0,
    correct: 0,
    error: 0,
    updated: 0,
    openings: 0,
    emptyOrOversize: 0,
  }
  for (const level of [0, 5, 12, 24])
    for (const shift of [-23, -8, 0, 14, 30]) {
      const image = structuredClone(bg)
      const { width: w, height: h, data } = image
      const truth = new Uint8Array(w * h)
      for (let i = 0; i < truth.length; i++) {
        const j = i - shift
        truth[i] = orig.expected[j] ?? 0
        for (let c = 0; c < 3; c++) {
          const target = bg.data[4 * i + c]
          data[4 * i + c] =
            target + level * noise() + (truth[i] ? contrast * (orig.data[4 * j + c] - target) : 0)
        }
      }
      const regions = reviewRegions([], detectRemoval(image))
      const { mask, area } = composeRemovalMask(
        w,
        h,
        regions,
        regions.map((r) => r.id),
        [],
      )
      totals.trials++
      let result = image
      if (area > 0 && area < w * h * 0.28) result = fillRemoval(image, mask)
      else totals.emptyOrOversize++
      for (let i = 0; i < truth.length; i++) {
        totals.expected += truth[i]
        totals.selected += mask[i]
        totals.correct += mask[i] * truth[i]
        let x = i % w,
          y = Math.floor(i / w)
        if (
          !truth[i] &&
          ((x >= 58 && x < 113 && y > 27 && y < 84) || (x >= 224 && x <= 267 && y >= 26 && y <= 151))
        )
          totals.openings += mask[i]
        if (truth[i])
          for (let c = 0; c < 3; c++) {
            totals.error += Math.abs(data[4 * i + c] - bg.data[4 * i + c])
            totals.updated += Math.abs(result.data[4 * i + c] - bg.data[4 * i + c])
          }
      }
    }
  const percent = (x) => Math.round(x * 1000) / 10
  if (totals.openings || totals.emptyOrOversize) throw Error(JSON.stringify({ contrast, ...totals }))
  console.log({
    contrast,
    trials: totals.trials,
    emptyOrOversize: totals.emptyOrOversize,
    recall: percent(totals.correct / totals.expected),
    precision: percent(totals.correct / (totals.selected || 1)),
    openingPixelsInMask: totals.openings,
    errorReduction: percent(1 - totals.updated / totals.error),
  })
}
