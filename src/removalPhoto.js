import { composeRemovalMask, decodeRemovalRegions, detectRemoval, scaledSize } from './removalMask.js'
import { fillRemoval } from './removalFill.js'

function canvas(width, height) {
  const node = document.createElement('canvas')
  node.width = width
  node.height = height
  return node
}

function release(node) {
  node.width = node.height = 1
}

function png(node) {
  return new Promise((resolve, reject) =>
    node.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('Could not encode the photo.'))),
      'image/png',
    ),
  )
}

export async function loadRemovalPhoto(source, signal) {
  if (typeof source !== 'string' && (!source.size || source.size > 30 * 1024 ** 2))
    throw Error('Choose a photo under 30 MB.')
  const upload = typeof source !== 'string' && URL.createObjectURL(source)
  const photo = new Image()
  photo.src = upload || source
  try {
    try {
      await photo.decode()
    } catch {
      throw Error('This photo could not be opened. Try a JPEG, PNG or WebP.')
    }
    signal.throwIfAborted()
    if (Math.min(photo.naturalWidth, photo.naturalHeight) < 24)
      throw Error('Choose a photo at least 24 × 24 pixels.')
    const [width, height] = scaledSize(photo.naturalWidth, photo.naturalHeight, 1600)
    const main = canvas(width, height)
    const thumb = canvas(...scaledSize(width, height, 288))
    const native = canvas(...scaledSize(width, height, 720))
    try {
      const context = main.getContext('2d', { willReadFrequently: true, alpha: false })
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      context.drawImage(photo, 0, 0, width, height)
      const thumbnail = thumb.getContext('2d', { willReadFrequently: true })
      thumbnail.drawImage(main, 0, 0, thumb.width, thumb.height)
      native.getContext('2d').drawImage(main, 0, 0, native.width, native.height)
      return {
        image: context.getImageData(0, 0, width, height),
        thumbnail: thumbnail.getImageData(0, 0, thumb.width, thumb.height),
        base64: native.toDataURL('image/jpeg', 0.88).split(',')[1],
        original: await png(main),
      }
    } finally {
      release(main)
      release(thumb)
      release(native)
    }
  } finally {
    if (upload) URL.revokeObjectURL(upload)
  }
}

export async function removalOutput({ data, width, height }) {
  const node = canvas(width, height)
  try {
    node.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
    return { blob: await png(node), note: node.toDataURL('image/jpeg', 0.92) }
  } finally {
    release(node)
  }
}

export function processRemoval(task, payload) {
  if (task === 'detect') return detectRemoval(payload)
  const { image, regions, selected, strokes } = payload
  const { mask } = composeRemovalMask(image.width, image.height, regions, selected, strokes)
  return fillRemoval(image, mask)
}

export async function removalJob(task, payload, signal) {
  signal.throwIfAborted()
  if (typeof Worker === 'undefined' || typeof __SITEFOLD_REMOVAL__ === 'undefined') {
    await new Promise((resolve) => setTimeout(resolve, 20))
    signal.throwIfAborted()
    return processRemoval(task, payload)
  }
  const url = URL.createObjectURL(new Blob([__SITEFOLD_REMOVAL__], { type: 'text/javascript' }))
  const unavailable = Error('Image worker unavailable.')
  let worker, abort
  try {
    try {
      worker = new Worker(url)
    } catch {
      throw unavailable
    }
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = (event) => {
        event.preventDefault()
        reject(unavailable)
      }
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.value))
      worker.postMessage({ task, payload })
    })
  } catch (error) {
    if (error !== unavailable) throw error
    signal.throwIfAborted()
    return processRemoval(task, payload)
  } finally {
    if (abort) signal.removeEventListener('abort', abort)
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}

export async function nativeRemovalMasks(base64, signal) {
  const handler =
    globalThis.location?.protocol === 'file:' &&
    globalThis.webkit?.messageHandlers?.sitefoldFurnitureMasks
  if (!handler) return []
  let deadline, abort
  try {
    signal.throwIfAborted()
    const response = await Promise.race([
      handler.postMessage({ base64 }),
      new Promise((resolve) => {
        deadline = setTimeout(() => resolve(null), 12000)
        abort = () => resolve(null)
        signal.addEventListener('abort', abort, { once: true })
      }),
    ])
    if (typeof response === 'string' && response.length <= 1_500_000)
      return decodeRemovalRegions(JSON.parse(response))
    return []
  } catch {
    return []
  } finally {
    clearTimeout(deadline)
    if (abort) signal.removeEventListener('abort', abort)
  }
}
