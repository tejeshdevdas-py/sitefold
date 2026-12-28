import { sides, sideAspect, readExterior, validateJpeg } from './exterior.js'
import { detectElevation, rectifyElevation, measureElevation } from './photoSurvey.js'
import { assignElevations } from './facadeMatch.js'

function paint(w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  return ctx
}
const release = (ctx) => {
  ctx.canvas.width = ctx.canvas.height = 1
}
const pixels = (ctx) => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
async function decode(src) {
  const img = new Image()
  img.src = src
  try {
    await img.decode()
  } catch {
    throw Error('Could not read the image. Try JPEG, PNG or WebP.')
  }
  return img
}
async function fromFile(file, limit) {
  if (
    !file ||
    file.size > 32 * 1024 * 1024 ||
    !/^(?:image\/(?:jpe?g|png|webp|heic|heif|avif))$/i.test(file.type)
  )
    throw Error('Choose a supported photo up to 32 MB. Try JPEG, PNG or WebP.')
  const url = URL.createObjectURL(file)
  try {
    const img = await decode(url)
    const { naturalWidth: w, naturalHeight: h } = img
    if (Math.min(w, h) < 64 || w * h > 85000000 || Math.max(w, h) > 10 * Math.min(w, h))
      throw Error('Use a clear photograph of one complete side of the building.')
    const k = Math.min(1, limit / Math.max(w, h))
    const ctx = paint(Math.round(w * k), Math.round(h * k))
    ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return ctx
  } finally {
    URL.revokeObjectURL(url)
  }
}

const encode = (canvas, quality = 0.93) => validateJpeg(canvas.toDataURL('image/jpeg', quality))
function jpeg({ width, height, data }) {
  const ctx = paint(width, height)
  try {
    ctx.putImageData(new ImageData(data, width, height), 0, 0)
    return encode(ctx.canvas)
  } finally {
    release(ctx)
  }
}
export async function roofDetail(file) {
  const ctx = await fromFile(file, 1200)
  try {
    return encode(ctx.canvas)
  } finally {
    release(ctx)
  }
}
// Control-point edits retain the original input. Reuse its decoded pixels
// until the bake succeeds, then keep only the JPEG for later adjustments.
const prepared = new WeakMap()

function analyse(ctx, name, aspect) {
  const { width, height } = ctx.canvas
  const k = Math.min(1, 880 / Math.max(width, height))
  const small = paint(Math.round(width * k), Math.round(height * k))
  try {
    small.drawImage(ctx.canvas, 0, 0, small.canvas.width, small.canvas.height)
    const px = pixels(small)
    const { quad, ridge, confidence } = detectElevation(px, { aspect })
    const preview = rectifyElevation(px, { quad, ridge }, { maxSize: 240 }).wall
    const original = { quad, ridge }
    if (k === 1) prepared.set(original, px)
    else {
      try {
        prepared.set(original, pixels(ctx))
      } catch (error) {
        if (error.name !== 'InvalidStateError') throw error
      }
    }
    return {
      name,
      width,
      height,
      src: encode(ctx.canvas, 0.94),
      quad,
      ridge,
      confidence,
      original,
      preview,
    }
  } finally {
    release(small)
    release(ctx)
  }
}

export async function samplePhotos(sheet, frame, progress) {
  const img = await decode(sheet)
  const w = img.naturalWidth / 2,
    h = img.naturalHeight / 2
  const output = {}
  for (const [i, side] of sides.entries()) {
    await progress('Reading ' + side + ' elevation…')
    const ctx = paint(w, h)
    ctx.drawImage(img, (i % 2) * w, Math.floor(i / 2) * h, w, h, 0, 0, w, h)
    output[side] = analyse(ctx, side + '.webp', sideAspect(frame, side))
  }
  return output
}

export async function loadElevations(files, floors, angle, frame, available, progress) {
  if (files.length < 1 || files.length > available.length)
    throw Error('Choose one image for each available side, up to ' + available.length + '.')
  const loaded = []
  for (const file of files) {
    await progress('Analysing photo ' + (loaded.length + 1) + ' of ' + files.length + '…')
    const ctx = await fromFile(file, 1700)
    loaded.push(
      analyse(ctx, file.name, available.length === 1 ? sideAspect(frame, available[0]) : undefined),
    )
  }
  const matches = assignElevations(loaded, floors, angle, available)
  const result = {}
  matches.forEach(({ side, uncertain }, i) => {
    result[side] = { ...loaded[i], uncertain }
  })
  return result
}

export function evidence(photos) {
  const measures = {}
  for (const [side, p] of Object.entries(photos)) {
    if (!p.saved) measures[side] = measureElevation(p)
    else if (p.saved.measure) measures[side] = p.saved.measure
  }
  return measures
}

// Reopening during this session permits adjusting the original control
// points. Persist only the rectified surfaces, never the surrounding scene.
const originals = new WeakMap()
export function reopen(exterior) {
  if (!exterior) return {}
  return (
    originals.get(exterior) ??
    Object.fromEntries(
      Object.entries(exterior.faces).map(([side, saved]) => [side, { src: saved.src, saved }]),
    )
  )
}

async function elevationPixels({ src, width, height }, side) {
  const image = await decode(src)
  const ctx = paint(width, height)
  try {
    ctx.drawImage(image, 0, 0)
    return pixels(ctx)
  } catch (error) {
    if (error.name !== 'InvalidStateError') throw error
  } finally {
    release(ctx)
  }

  // WebKit can fail to provide the full pixel buffer. Read the same rows
  // through a smaller surface without rescaling or changing control points.
  await new Promise((resolve) => setTimeout(resolve, 0))
  const rows = Math.min(64, height)
  const strip = paint(width, rows)
  try {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y += rows) {
      const count = Math.min(rows, height - y)
      strip.drawImage(image, 0, y, width, count, 0, 0, width, count)
      data.set(strip.getImageData(0, 0, width, count).data, y * width * 4)
    }
    return { data, width, height }
  } catch (error) {
    if (error.name !== 'InvalidStateError') throw error
    throw Error('Could not read the ' + side + ' photo. Retry or replace that elevation.')
  } finally {
    release(strip)
  }
}

export async function bakeExterior(photos, frame, angle, roof, progress) {
  const faces = {}
  for (const [side, p] of Object.entries(photos)) {
    if (p.saved) {
      faces[side] = p.saved
      continue
    }
    await progress('Fitting ' + side + ' elevation…')
    const image = prepared.get(p.original) ?? (await elevationPixels(p, side))
    const projection = rectifyElevation(image, p, {
      aspect: sideAspect(frame, side),
      maxSize: 1536,
    })
    const { rise, span } = measureElevation(p)
    faces[side] = { src: jpeg(projection.wall), measure: { rise, span } }
    if (projection.roof) faces[side].slope = jpeg(projection.roof)
    if (projection.gable) faces[side].gable = jpeg(projection.gable)
  }
  const value = readExterior({ version: 1, angle, faces, roof })
  for (const photo of Object.values(photos)) prepared.delete(photo.original)
  originals.set(value, photos)
  return value
}
