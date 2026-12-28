import engine from './gaussian.wasm'
import { optimizer } from './splatTraining.js'
import { exampleTraining } from './splatExample.js'
import { maskExterior } from './trainingMask.js'
let paused = false,
  request
self.onmessage = ({ data }) => {
  if (data.type === 'start') run(data).catch((e) => postMessage({ type: 'error', message: e.message }))
  else if (data.type === 'pause') paused = true
  else if (data.type === 'frame' && request) {
    const pending = request
    request = null
    if (data.error) pending.reject(Error(data.error))
    else pending.resolve(data.image)
  }
}
function fetchFrame(index) {
  return new Promise((resolve, reject) => {
    request = { resolve, reject }
    postMessage({ type: 'frame', index })
  })
}

async function run(input) {
  const source = input.example ? exampleTraining() : input
  const { steps, frames } = source
  const cache = new Map()
  let bytes = 0
  async function view(index) {
    if (cache.has(index)) return cache.get(index)
    const image = input.example ? source.frame(index) : await fetchFrame(index)
    if (input.maskExterior) maskExterior(image, input.seed)
    cache.set(index, image)
    bytes += image.rgba.byteLength
    while (bytes > 24 * 1024 ** 2) {
      const first = cache.keys().next().value
      bytes -= cache.get(first).rgba.byteLength
      cache.delete(first)
    }
    return image
  }
  const model = await optimizer(engine, { ...source, steps, checkpoint: input.checkpoint })
  const { state, trainCount } = model
  const holdout = frames - trainCount
  let before = input.checkpoint?.before
  input.checkpoint = null
  const psnr = (mse) => -10 * Math.log10(Math.max(1e-12, mse))
  async function evaluate() {
    let total = 0,
      display
    for (let i = trainCount; i < frames; i++) {
      const target = await view(i)
      const result = model.measure(target, i === trainCount)
      total += result.mse
      if (result.rgba)
        display = {
          width: target.width,
          height: target.height,
          target: target.rgba,
          prediction: result.rgba,
        }
    }
    const quality = psnr(total / holdout)
    before ??= quality
    postMessage({ type: 'preview', ...state, steps, quality, before, holdout, trainCount, ...display })
  }
  await evaluate()
  const interval = Math.max(25, Math.round(steps / 6))
  let last = 0
  while (!paused && state.step < steps) {
    const target = await view(state.step % trainCount)
    const loss = model.update(target)
    if (state.step % interval === 0 && state.step !== steps) {
      await evaluate()
      sendCheckpoint()
    }
    if (performance.now() - last > 125) {
      last = performance.now()
      postMessage({ type: 'progress', ...state, steps, loss })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  if (state.step) await evaluate()
  sendCheckpoint()
  const cloud = model.cloud()
  postMessage({ type: 'done', paused: state.step < steps, cloud }, [cloud.data.buffer, cloud.sh.buffer])
  function sendCheckpoint() {
    const snapshot = { ...model.save(), before, steps }
    postMessage({ type: 'checkpoint', snapshot }, [
      snapshot.params.buffer,
      snapshot.first.buffer,
      snapshot.second.buffer,
      snapshot.scores.buffer,
    ])
  }
}
