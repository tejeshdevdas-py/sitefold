import { unpackReconstruction, fitReconstruction } from './nativeSurface.js'

let input
let source
self.onmessage = ({ data }) => {
  try {
    if (data.bytes) {
      input = unpackReconstruction(data.bytes)
      source = data.bytes
      self.postMessage({ atlas: input.atlas })
      input.atlas = null
    } else {
      const mesh = fitReconstruction(input, data.floors, data.pixels)
      self.postMessage({ mesh })
      self.close()
    }
  } catch (e) {
    // Return the original buffer only for a valid mesh that failed to fit.
    // A transfer avoids cloning several megabytes for a second attempt.
    self.postMessage(
      {
        error: e.message || 'Photo alignment failed. Check the floor plan and capture coverage.',
        source,
      },
      source ? [source] : [],
    )
    self.close()
  }
}
