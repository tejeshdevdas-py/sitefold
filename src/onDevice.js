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

// At most one failed fit, in memory only. Closing the editor discards it.
let failed
const changes = new EventTarget()
export function watchCapture(update) {
  changes.addEventListener('change', update)
  return () => changes.removeEventListener('change', update)
}
export function discardCapture() {
  if (!failed) return
  clearTimeout(failed.timer)
  failed = null
  changes.dispatchEvent(new Event('change'))
}
export function hasCapture(project) {
  return !!failed && failed.id === project.id && failed.expires > Date.now()
}
function retainCapture(project, bytes) {
  discardCapture()
  const duration = 10 * 60 * 1000
  failed = {
    id: project.id,
    bytes,
    expires: Date.now() + duration,
    timer: setTimeout(discardCapture, duration),
  }
  changes.dispatchEvent(new Event('change'))
}

export async function reconstructOnDevice(project, progress, signal, retry = false) {
  if (retry && !hasCapture(project)) throw Error('This capture expired. Reconstruct a new set.')
  const bytes = retry ? failed.bytes : await capturePhotoMesh(signal, progress)
  if (!bytes || signal.aborted) return null
  discardCapture()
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
          if (data.error) {
            if (data.source && !signal.aborted) retainCapture(project, data.source)
            throw Error(data.error)
          }
          if (data.atlas) {
            atlas = data.atlas
            const pixels = await downsample(atlas)
            signal.throwIfAborted()
            worker.postMessage(
              {
                pixels: { width: pixels.width, height: pixels.height, data: pixels.data },
                floors: surveyInput(project.floors),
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
    (model.stats.source === 'realitykit' || (model.stats.source === 'sitefold' && !!model.detail)) &&
    model.stats.confidence >= 0.8 &&
    model.stats.residual <= 0.1 &&
    !model.warnings.length &&
    !model.alternatives.length
  )
}
