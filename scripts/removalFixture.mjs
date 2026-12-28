export function roomFixture(furnished = true) {
  const width = 300,
    height = 220
  const image = new Uint8ClampedArray(width * height * 4),
    expected = new Uint8Array(width * height)
  const inWindow = (x, y) => x >= 57 && x <= 113 && y >= 27 && y <= 84
  const inside = (x, y, l, t, r, b) => x >= l && x <= r && y >= t && y <= b
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const wall = Math.round(210 + x * 0.045 - y * 0.03)
      const plank = (x + 0.24 * y) % 38 < 1.7 ? 8 : 0
      const pattern = 4 * Math.sin(x / 3 + y / 16) + 2 * Math.sin(x / 1.7 - y / 8)
      let color =
        y < 148
          ? [wall, wall - 5, wall - 16]
          : y < 153
            ? [194, 187, 176]
            : [
                162 + y * 0.1 - plank + pattern,
                123 + y * 0.1 - plank + pattern,
                92 + y * 0.1 - plank + pattern,
              ]
      if (inWindow(x, y)) {
        const trim = x < 60 || x > 110 || y < 30 || y > 81 || x === 86 || y === 56
        color = trim ? [107, 120, 122] : [136, 170 + y * 0.24, 188 + x * 0.13]
      }
      if (inside(x, y, 223, 25, 268, 152)) {
        const trim = x < 227 || x > 264 || y < 29
        color = trim ? [103, 91, 73] : [131, 109, 89]
      }
      const sofaBack = inside(x, y, 61, 110, 178, 155) && !(x < 67 && y < 115) && !(x >= 170 && y < 116)
      const sofaArms = inside(x, y, 52, 136, 186, 168)
      const feet = inside(x, y, 56, 168, 64, 183) || inside(x, y, 174, 168, 181, 184)
      const table = inside(x, y, 200, 175, 253, 185)
      const legs = inside(x, y, 202, 185, 206, 210) || inside(x, y, 245, 185, 249, 210)
      if (sofaBack || sofaArms || feet || table || legs) {
        expected[i] = 1
        if (furnished) {
          color =
            table || legs || feet
              ? [61 + pattern, 46 + pattern, 34 + pattern]
              : [48 + pattern, 75 + pattern + (y >= 151 ? 10 : 0), 78 + pattern]
        }
      }
      image.set([...color, 255], i * 4)
    }
  }
  return { width, height, data: image, expected }
}

export function uniformFixture(width = 84, height = 62) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([140, 155, 168, 255], i * 4)
  return { width, height, data }
}
