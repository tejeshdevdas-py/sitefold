// Only the self-contained iOS build installs handlers in its local main frame.
const handlers = globalThis.location?.protocol === 'file:' && globalThis.webkit?.messageHandlers
export const nativeScanner = !!handlers?.sitefoldScan

export async function scanRoom() {
  const response = await handlers.sitefoldScan.postMessage({})
  return response ? JSON.parse(response) : null
}

async function share(blob, name) {
  if (blob.size > 32 * 1024 * 1024)
    throw Error(
      'Exports in the iOS app are limited to 32 MB. Reduce the amount of photo data and retry.',
    )
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(Error('Could not prepare this file.'))
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.readAsDataURL(blob)
  })
  return handlers.sitefoldShare.postMessage({ name, base64 })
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
