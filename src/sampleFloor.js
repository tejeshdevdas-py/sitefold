import { edges, pt, rect } from './geometry.js'

// Four synthetic surveys in independent frames. The bathroom has no direct
// connection to the first room, so it must be reached through the kitchen.
function scan(name, w, d, rotation, tx, ty, holes, objects) {
  const theta = (rotation * Math.PI) / 180
  const rotate = ({ x, y }) =>
    pt(tx + x * Math.cos(theta) - y * Math.sin(theta), ty + x * Math.sin(theta) + y * Math.cos(theta))
  const floor = rect(0, 0, w, d).map(rotate)
  return {
    format: 'sitefold-lidar',
    version: 1,
    units: 'm',
    name,
    floors: [floor],
    walls: edges(floor).map(([a, b]) => ({ a, b, height: 2.7, confidence: 'high' })),
    openings: holes.map(([type, x, y, width]) => {
      const end = (s) =>
        rotate(x === 0 || x === w ? pt(x, y + (s * width) / 2) : pt(x + (s * width) / 2, y))
      return { type, a: end(-1), b: end(1), confidence: 'high' }
    }),
    objects: objects.map(([type, x, y, w, d, angle = 0]) => ({
      type,
      ...rotate({ x, y }),
      w,
      d,
      angle: angle + rotation,
      confidence: 'high',
    })),
  }
}

export const sampleFloor = [
  scan(
    'Living room',
    5.2,
    4,
    0,
    9,
    -2,
    [
      ['window', 2, 0, 2.4],
      ['door', 5.2, 2.95, 0.92],
      ['passage', 3.65, 4, 1.52],
    ],
    [
      ['sofa', 0.75, 2, 2.5, 1, 270],
      ['table', 2.03, 1.95, 1.22, 0.68, 90],
      ['chair', 3.85, 0.88, 0.84, 0.83, 26],
      ['tv', 4.98, 1.56, 1.4, 0.34, 90],
    ],
  ),
  scan(
    'Bathroom',
    3.6,
    3.5,
    -31,
    -6,
    9,
    [
      ['door', 0, 1.5, 0.76],
      ['window', 3.6, 2.2, 1.03],
    ],
    [
      ['bath', 2.25, 0.55, 2, 0.87],
      ['sink', 1.22, 3.14, 0.91, 0.65, 180],
      ['toilet', 2.75, 2.99, 0.53, 0.77, 180],
    ],
  ),
  scan(
    'Bedroom',
    3.6,
    4,
    137,
    -10,
    14,
    [
      ['door', 0, 2.95, 0.93],
      ['window', 3.6, 2, 1.6],
    ],
    [
      ['bed', 1.8, 1.23, 1.66, 2.2],
      ['wardrobe', 2.32, 3.63, 2.24, 0.61, 180],
    ],
  ),
  scan(
    'Kitchen',
    5.2,
    3.5,
    68,
    31,
    8,
    [
      ['passage', 3.65, 0, 1.5],
      ['door', 5.2, 1.5, 0.75],
      ['window', 0, 1.56, 1.7],
    ],
    [
      ['counter', 0.39, 1.83, 2.94, 0.64, 270],
      ['counter', 2.65, 3.14, 3.85, 0.67, 180],
      ['fridge', 1.21, 0.48, 0.84, 0.72],
      ['table', 2.75, 1.7, 1.53, 0.81],
    ],
  ),
]
export const sampleKinds = ['living', 'bathroom', 'bedroom', 'kitchen']
