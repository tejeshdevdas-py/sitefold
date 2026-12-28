import { processRemoval } from './removalPhoto.js'

self.onmessage = ({ data: { task, payload } }) => {
  try {
    const value = processRemoval(task, payload)
    const transfer = task === 'detect' ? value.map((region) => region.mask.buffer) : [value.data.buffer]
    self.postMessage({ value }, transfer)
  } catch (error) {
    self.postMessage({ error: error.message || 'Image processing failed.' })
  }
}
