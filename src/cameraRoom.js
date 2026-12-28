import { lengthText } from './geometry.js'

// Keep only the original measurement context. Edits can later resize, split
// or remove walls, so referenceWall always indexes the original scan.
export function readCameraRoom(value) {
  const {
    method,
    heightMeasured,
    heightEntered,
    scaled,
    guided,
    residual,
    referenceWall,
    referenceLength,
    scaleMarker,
    capture,
  } = value || {}
  if (
    !['motion', 'photos'].includes(method) ||
    ![heightMeasured, scaled, guided].every((v) => typeof v === 'boolean') ||
    (heightEntered != null && typeof heightEntered !== 'boolean') ||
    (heightEntered && !heightMeasured) ||
    !Number.isFinite(residual) ||
    residual < 0 ||
    residual > 200
  )
    throw Error('Invalid camera measurements. Export the room scan again.')
  const camera = { method, heightMeasured, scaled, guided, residual }
  if (value.experimental === true) camera.experimental = true
  if (heightEntered != null) camera.heightEntered = heightEntered
  if (capture != null) {
    if (capture !== 'video' || method !== 'photos') throw Error('Unknown camera input.')
    camera.capture = capture
  }
  if (scaleMarker != null) {
    if (
      !scaled ||
      scaleMarker !== 0.15 ||
      method !== 'photos' ||
      referenceWall != null ||
      referenceLength != null
    )
      throw Error('Invalid printed scale marker.')
    camera.scaleMarker = scaleMarker
  } else if (scaled) {
    if (
      !Number.isInteger(referenceWall) ||
      referenceWall < 0 ||
      referenceWall >= 200 ||
      !Number.isFinite(referenceLength) ||
      referenceLength < 0.1 ||
      referenceLength > 200
    )
      throw Error('Check the reference wall and its length.')
    camera.referenceWall = referenceWall
    camera.referenceLength = referenceLength
  } else if (method === 'photos' || referenceWall != null || referenceLength != null) {
    throw Error('This room needs a known wall length. Set the scale in the scanner and try again.')
  }
  return camera
}

export function cameraSource(camera) {
  if (camera.capture === 'video') return 'Room video'
  if (camera.method === 'photos') return 'Room photos'
  return camera.guided ? 'Guided camera scan' : 'Camera scan'
}

export function cameraScale(camera, units) {
  if (camera.scaleMarker) return 'Printed scale marker · 15 cm'
  return camera.scaled
    ? 'Reference wall · ' + lengthText(camera.referenceLength, units)
    : 'Scale from camera motion'
}

export function wallFit(camera, units) {
  if (!camera || camera.guided || !camera.residual) return ''
  const inches = units === 'ft'
  const distance = camera.residual / (inches ? 0.0254 : 0.01)
  return (distance < 0.1 ? 'under 0.1' : distance.toFixed(1)) + (inches ? ' in' : ' cm')
}
