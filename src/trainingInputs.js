import { cameraValid, fittedCamera, presets } from './splatTraining.js'
import { validateJpeg } from './exterior.js'
import { meshGaussians } from './twinData.js'

const bridge =
  globalThis.location?.protocol === 'file:' && globalThis.webkit?.messageHandlers?.sitefoldTraining
export const hasTrainingArchive = !!bridge
const validSize = (n) => Number.isSafeInteger(n) && n >= 8 && n <= 16384
function verifyViews(views) {
  if (
    !Array.isArray(views) ||
    views.length < 3 ||
    views.length > 400 ||
    views.some((v) => !v || !cameraValid(v.pose) || !validSize(v.width) || !validSize(v.height))
  )
    throw Error('Use 3–400 calibrated photos with valid intrinsics and rotations.')
  if (new Set(views.map((v) => v.pose.slice(4, 7).join(','))).size < 3)
    throw Error('Use at least three different camera positions.')
}

export function readTrainingSet(value, budget) {
  if (value?.format !== 'sitefold-training' || value.version !== 1)
    throw Error('Choose a Sitefold training set.')
  const { views, points } = value
  verifyViews(views)
  if (
    !Array.isArray(points) ||
    !points.length ||
    points.length > 60000 ||
    points.some(
      (row) =>
        !Array.isArray(row) ||
        row.length !== 7 ||
        !row.every((x) => Number.isFinite(x) && Math.abs(x) < 1e5) ||
        row[3] <= 1e-6 ||
        row[3] > 500 ||
        row.slice(4).some((x) => x < 0 || x > 255),
    )
  )
    throw Error('Invalid point positions, sizes or colors.')
  for (const view of views) validateJpeg(view.src, 4096)
  const n = Math.min(points.length, budget)
  const seed = new Float32Array(n * 12)
  for (let i = 0; i < n; i++) {
    const [x, y, z, s, r, g, b] = points[Math.floor((i * points.length) / n)]
    seed.set(
      [x, y, z, 0.7, s, s, s, 1, 0, 0, 0, Math.round(r) * 65536 + Math.round(g) * 256 + Math.round(b)],
      i * 12,
    )
  }
  return { views, seed }
}

async function photo(view, edge) {
  const image = new Image()
  image.src = view.src
  await image.decode()
  if (image.naturalWidth !== view.width || image.naturalHeight !== view.height)
    throw Error('Photo and calibration sizes differ.')
  const factor = Math.min(1, edge / Math.max(view.width, view.height))
  const canvas = document.createElement('canvas')
  const width = (canvas.width = Math.max(1, Math.round(view.width * factor)))
  const height = (canvas.height = Math.max(1, Math.round(view.height * factor)))
  try {
    const c = canvas.getContext('2d', { willReadFrequently: true })
    c.drawImage(image, 0, 0, width, height)
    return { width, height, rgba: c.getImageData(0, 0, width, height).data }
  } finally {
    canvas.width = canvas.height = 1
  }
}

export async function trainingInput(source, mesh, file, preset, atlas) {
  const { initial, edge } = presets[preset]
  const transforms = []
  const native = source === 'native'
  const read = async (index) =>
    JSON.parse(await bridge.postMessage({ id: mesh.detail.id, index, edge }))
  let views, seed
  if (native) {
    if (!bridge || !mesh?.detail)
      throw Error('Open a locally reconstructed exterior in the iPhone or iPad app.')
    views = await read(-1)
    verifyViews(views)
    transforms.push(mesh.detail.fit, mesh.matrix)
    seed = meshGaussians(mesh, await atlas(mesh.atlas), initial).data
  } else {
    if (!file?.size || file.size > 64 * 1024 * 1024)
      throw Error('Choose a calibrated .sftrain file up to 64 MB.')
    let value
    try {
      value = JSON.parse(await file.text())
    } catch {
      throw Error('This training file is unreadable.')
    }
    ;({ views, seed } = readTrainingSet(value, initial))
  }
  async function frame(index) {
    const view = views[index]
    const input = native ? await read(index) : await photo(view, edge)
    const { width, height } = input
    if (!validSize(width) || !validSize(height) || Math.max(width, height) > edge)
      throw Error('Invalid photo size.')
    const rgba = native ? Uint8Array.from(atob(input.rgba), (c) => c.charCodeAt(0)) : input.rgba
    if (rgba.length !== width * height * 4) throw Error('Incomplete camera image.')
    return { width, height, rgba, pose: fittedCamera(view, width, height, transforms) }
  }
  return { frames: views.length, seed, frame }
}

export async function trainingKey(source, mesh, file, preset) {
  if (source === 'example') return 'cabin-1'
  if (source === 'native')
    return JSON.stringify(['exterior-mask-1', mesh.detail.id, preset, mesh.detail.fit, mesh.matrix])
  if (!file || file.size > 64 * 1024 * 1024)
    throw Error('Choose a calibrated .sftrain file up to 64 MB.')
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return (
    preset + '-' + Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
  )
}

export function checkpoint(key, action, value) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('sitefold-training', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('progress')
    req.onerror = () => reject(Error('Local training storage is unavailable.'))
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction('progress', action === 'get' ? 'readonly' : 'readwrite')
        const store = tx.objectStore('progress')
        const job =
          action === 'save'
            ? store.put(value, key)
            : action === 'remove'
              ? store.delete(key)
              : store.get(key)
        tx.oncomplete = () => resolve(job.result)
        tx.onabort = () => reject(Error('Training progress could not be saved. Check free space.'))
      } catch (e) {
        reject(e)
      } finally {
        db.close()
      }
    }
  })
}
