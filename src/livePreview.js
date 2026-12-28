export const capturePreviewEvent = 'sitefold-live-capture'
export const previewInterval = 500
export const previewTimeout = 4000
export const maxPreviewMessage = 8 * 1024

// An in-progress preview has no room identity or topology. Only centimetre
// wall endpoints enter this record. The editor cannot import it as a scan.
export function liveWalls(value) {
  if (!Array.isArray(value) || !value.length || value.length > 64)
    throw Error('Invalid live wall preview.')
  return value.map((wall) => {
    if (
      !Array.isArray(wall) ||
      wall.length !== 4 ||
      wall.some((axis) => !Number.isFinite(axis) || Math.abs(axis) > 10000)
    )
      throw Error('Invalid live wall preview.')
    return wall.map((axis) => Math.round(axis * 100) / 100)
  })
}
