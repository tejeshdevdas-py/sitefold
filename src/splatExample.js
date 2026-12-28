// A small, independently rasterized cabin for testing the full optimizer
// without asking for camera permissions or downloading somebody's photographs.
export function exampleTraining(variation = 0) {
  const faces = []
  const ink = [37, 59, 61],
    brick = [196, 124, 80],
    light = [245, 221, 176],
    pine = [44, 112, 96]
  const quad = (p, a, b, color) => faces.push({ p, a, b, color })
  const width = 3.1 + variation * 0.12
  const side = width / 2
  quad([-side, 0, 1], [width, 0, 0], [0, 2, 0], brick)
  quad([side, 0, -1], [-width, 0, 0], [0, 2, 0], brick)
  for (const sign of [-1, 1]) {
    quad([side * sign, 0, -1], [0, 0, 2], [0, 2, 0], sign < 0 ? [161, 89, 58] : [173, 102, 60])
    quad([side * sign * 1.005, 0.83, -0.4], [0, 0, 0.8], [0, 0.76, 0], light)
    quad([side * sign * 1.01, 0.92, -0.31], [0, 0, 0.62], [0, 0.58, 0], ink)
  }
  quad([-side - 0.12, 1.98, -1.13], [width + 0.24, 0, 0], [0, 0.57, 2.26], pine)
  quad([-side - 0.12, 1.85, -1.13], [width + 0.24, 0, 0], [0, 0.13, 0], ink)
  quad([-side - 0.12, 2.42, 1.13], [width + 0.24, 0, 0], [0, 0.13, 0], ink)
  quad([-side, 2, 1], [width, 0, 0], [0, 0.42, 0], light)
  for (const x of [-1.01, 0.96]) {
    quad([x - 0.31, 0.76, 1.012], [0.62, 0, 0], [0, 0.78, 0], light)
    quad([x - 0.24, 0.84, 1.02], [0.48, 0, 0], [0, 0.62, 0], ink)
  }
  quad([-0.35, 0, 1.015], [0.7, 0, 0], [0, 1.64, 0], light)
  quad([-0.28, 0.01, 1.03], [0.56, 0, 0], [0, 1.53, 0], pine)
  const data = []
  const length = (v) => Math.hypot(...v)
  const at = (p, a, b, u, v) => p.map((x, j) => x + a[j] * u + b[j] * v)
  const gap = 0.148
  for (const { p, a, b, color } of faces) {
    const nx = Math.ceil(length(a) / gap),
      ny = Math.ceil(length(b) / gap)
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const point = at(p, a, b, (i + 0.5) / nx, (j + 0.5) / ny)
        const avg = color.map((x) => Math.round(x * 0.55 + 63))
        data.push(
          ...point,
          0.74,
          0.103,
          0.096,
          0.083,
          1,
          0,
          0,
          0,
          avg[0] * 65536 + avg[1] * 256 + avg[2],
        )
      }
  }
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)
  const frame = (index) => {
    const angle = (index - 5) * 0.136 + variation * 0.08
    const alpha = 0.24 + 0.09 * Math.sin(index + variation)
    const s = Math.sin(angle),
      c = Math.cos(angle),
      t = Math.sin(alpha),
      d = Math.cos(alpha)
    const origin = [s * d * 6, 1.22 + t * 6, c * d * 6]
    const right = [c, 0, -s],
      down = [s * t, -d, c * t],
      front = [-s * d, -t, -c * d]
    const width = 112,
      height = 96,
      f = 116
    const pose = [f, f, (width - 1) / 2, (height - 1) / 2, ...origin, ...right, ...down, ...front]
    const rgba = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const ray = at(front, right, down, (x - pose[2]) / f, (y - pose[3]) / f)
        let rgb = [14, 21, 22],
          depth = Infinity
        for (const { p, a, b, color } of faces) {
          const normal = [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
          ]
          const delta = origin.map((v, k) => v - p[k])
          const z = -dot(normal, delta) / dot(normal, ray)
          if (!(z > 0 && z < depth)) continue
          const local = delta.map((v, k) => v + z * ray[k])
          const u = dot(a, local) / dot(a, a),
            v = dot(b, local) / dot(b, b)
          if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
            rgb = color
            depth = z
          }
        }
        rgba.set([...rgb, 255], (y * width + x) * 4)
      }
    return { width, height, pose, rgba }
  }
  return { seed: new Float32Array(data), frames: 12, edge: 112, limit: 3400, steps: 150, frame }
}
