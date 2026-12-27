import { unpackReconstruction, fitReconstruction } from './nativeSurface.js'

let input
self.onmessage = ({ data }) => {
  try {
    if (data.bytes) {
      input = unpackReconstruction(data.bytes)
      self.postMessage({ atlas: input.atlas })
      input.atlas = null
    } else {
      const mesh = fitReconstruction(input, data.floors, data.pixels)
      self.postMessage({ mesh })
      self.close()
    }
  } catch (e) {
    self.postMessage({
      error: e.message || 'Photo alignment failed. Check the floor plan and capture coverage.',
    })
    self.close()
  }
}
