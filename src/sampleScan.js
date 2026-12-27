import { edges, pt } from './geometry.js'

// A synthetic L-shaped studio, in the same metric format as the iOS bridge.
const corners = [pt(0, 0), pt(5.4, 0), pt(5.4, 3), pt(3.8, 3), pt(3.8, 4.1), pt(0, 4.1)]
export const sampleScan = {
  format: 'sitefold-lidar',
  version: 1,
  units: 'm',
  name: 'Studio',
  floors: [corners],
  walls: edges(corners).map(([a, b]) => ({ a, b, height: 2.65, confidence: 'high' })),
  openings: [
    { type: 'window', a: pt(0.55, 0), b: pt(2.45, 0), confidence: 'high' },
    { type: 'window', a: pt(5.4, 0.7), b: pt(5.4, 2.1), confidence: 'high' },
    { type: 'door', a: pt(2.55, 4.1), b: pt(3.45, 4.1), confidence: 'high' },
  ],
  objects: [
    { type: 'sofa', x: 0.63, y: 2.14, w: 2.17, d: 0.91, angle: 270, confidence: 'high' },
    { type: 'table', x: 1.9, y: 2.22, w: 1.22, d: 0.7, angle: 90, confidence: 'high' },
    { type: 'chair', x: 2.53, y: 0.78, w: 0.84, d: 0.82, angle: 27, confidence: 'low' },
    { type: 'bed', x: 4.29, y: 1.17, w: 1.65, d: 2.1, angle: 0, confidence: 'medium' },
  ],
}
