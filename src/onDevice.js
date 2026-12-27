import { capturePhotoMesh } from './native.js'
import { surveyInput } from './surveyMesh.js'
import { readExterior } from './exterior.js'

async function downsample(src) {
  const image = new Image()
  image.src = src
  await image.decode()
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 1536 / Math.max(image.naturalWidth, image.naturalHeight))
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return ctx.getImageData(0, 0, canvas.width, canvas.height)
  } finally {
    canvas.width = canvas.height = 1
    image.removeAttribute('src')
  }
}

export async function reconstructOnDevice(floors, progress, signal) {
  const bytes = await capturePhotoMesh(signal, progress)
  if (!bytes || signal.aborted) return null
  progress('Matching exterior walls to the measured floors…')
  const url = URL.createObjectURL(new Blob([__SITEFOLD_ALIGNMENT__], { type: 'text/javascript' }))
  let worker
  try {
    worker = new Worker(url)
    return await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      let atlas
      worker.onerror = () =>
        reject(Error('Could not start on-device alignment. Reopen Sitefold and try again.'))
      worker.onmessage = async ({ data }) => {
        try {
          if (data.error) throw Error(data.error)
          if (data.atlas) {
            atlas = data.atlas
            const pixels = await downsample(atlas)
            signal.throwIfAborted()
            worker.postMessage(
              {
                pixels: { width: pixels.width, height: pixels.height, data: pixels.data },
                floors: surveyInput(floors),
              },
              [pixels.data.buffer],
            )
          } else {
            resolve(readExterior({ ...data.mesh, atlas }))
          }
        } catch (e) {
          reject(e)
        }
      }
      worker.postMessage({ bytes }, [bytes])
    })
  } finally {
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}

export function canAutoMerge(model) {
  return (
    model.stats.source === 'realitykit' &&
    model.stats.confidence >= 0.8 &&
    model.stats.residual <= 0.1 &&
    !model.warnings.length &&
    !model.alternatives.length
  )
}
