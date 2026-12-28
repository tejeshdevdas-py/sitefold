// Only the self-contained iOS build installs handlers in its local main frame.
const handlers = globalThis.location?.protocol === 'file:' && globalThis.webkit?.messageHandlers
export const nativeScanner = !!handlers?.sitefoldScan
export const nativeCameraRoom = !!handlers?.sitefoldCameraRoom
export const nativeAR = !!handlers?.sitefoldRenovationAR

export async function previewAR(data) {
  if (!nativeAR) throw Error('Open the iPhone or iPad app for an AR preview.')
  return handlers.sitefoldRenovationAR.postMessage(JSON.stringify(data))
}
export const nativeCapture = nativeScanner || nativeCameraRoom
export const captureLabel = nativeCameraRoom ? 'Room capture' : 'LiDAR capture'
export const nativePhotos = !!(handlers?.sitefoldPhotos && handlers?.sitefoldPhotoRead)

// Keep each WebKit reply small, including when a UTF-8 character crosses
// a boundary. The native side never exposes a filesystem path.
export async function collectPhotoMesh(bridge, signal, progress) {
  const transfer = await bridge.sitefoldPhotos.postMessage({})
  if (!transfer) return null
  const { token, length } = transfer
  let done = false
  try {
    if (
      typeof token !== 'string' ||
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      length > 30 * 1024 ** 2
    )
      throw Error('Invalid on-device reconstruction size.')
    const bytes = new Uint8Array(length)
    let offset = 0
    while (offset < length) {
      signal.throwIfAborted()
      const value = await bridge.sitefoldPhotoRead.postMessage({ token, offset })
      if (typeof value !== 'string' || value.length > 512 * 1024) throw Error('Invalid mesh transfer.')
      const part = atob(value)
      if (!part.length || offset + part.length > length)
        throw Error('Incomplete reconstruction. Try again.')
      for (let i = 0; i < part.length; i++) bytes[offset++] = part.charCodeAt(i)
      progress('Preparing exterior · ' + Math.round((100 * offset) / length) + '%')
    }
    done = true
    return bytes.buffer
  } finally {
    if (!done) await bridge.sitefoldPhotoRead.postMessage({ token, discard: true }).catch(() => {})
  }
}

export async function capturePhotoMesh(signal, progress) {
  if (!nativePhotos) throw Error('Open the Sitefold app on a compatible iPhone or iPad.')
  return collectPhotoMesh(handlers, signal, progress)
}

export async function scanRoom({ livePreviewToken } = {}) {
  const response = await handlers.sitefoldScan.postMessage(livePreviewToken ? { livePreviewToken } : {})
  return response ? JSON.parse(response) : null
}

export async function scanCameraRoom() {
  if (!nativeCameraRoom) throw Error('Open Sitefold on an iPhone or iPad to scan a room.')
  const response = await handlers.sitefoldCameraRoom.postMessage({})
  if (response == null) return null
  const scan = JSON.parse(response)
  const rooms = scan?.format === 'sitefold-lidar-floor' ? scan.scans : [scan]
  if (!Array.isArray(rooms) || !rooms.length || !rooms.every((room) => room?.camera))
    throw Error('Camera measurements are missing. Try scanning the room again.')
  return scan
}

export async function hasDetailedModel(id) {
  if (!handlers?.sitefoldDetail || !handlers.sitefoldShare) return false
  return handlers.sitefoldDetail.postMessage({ id }).catch(() => false)
}

export function cancelDetailedExport() {
  handlers?.sitefoldDetail?.postMessage({ cancel: true }).catch(() => {})
}

export async function shareDetailedModel(blob, name, model, textures, roof) {
  const { id, fit, sections } = model.detail
  return share(blob, name, {
    id,
    fit,
    sections,
    bounds: model.bounds,
    adjustment: model.matrix,
    roof,
    textures,
  })
}

async function share(blob, name, detail) {
  if (blob.size > 32 * 1024 * 1024)
    throw Error(
      detail
        ? 'The measured interior exceeds the 32 MB transfer limit. Simplify the interior furnishings and retry.'
        : 'Exports in the iOS app are limited to 32 MB. Reduce the amount of photo data and retry.',
    )
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error('Could not prepare this file.'))
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.readAsDataURL(blob)
  })
  return handlers.sitefoldShare.postMessage({ name, base64, ...(detail ? { detail } : {}) })
}

export function nativeShare(blob, name) {
  if (!handlers?.sitefoldShare) return false
  share(blob, name).catch((error) => alert(error.message || 'Could not share this file.'))
  return true
}

export function printPage() {
  if (!handlers?.sitefoldPrint) return window.print()
  handlers.sitefoldPrint
    .postMessage({})
    .catch((error) => alert(error.message || 'Could not open the print dialog.'))
}
