import { readCameraRoom } from './cameraRoom.js'
import { edges, openingLine, pt } from './geometry.js'
import { parseLidar } from './lidar.js'
import { furniture } from './model.js'
import { packScans, unpackScans } from './scanBundle.js'
import { maxScans } from './mergeScans.js'

export const maxLiveBytes = 1024 * 1024
const text = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const confidences = ['high', 'medium', 'low']
const openingTypes = ['door', 'window', 'passage']

function number(value, min = -10000, max = 10000) {
  if (!Number.isFinite(value) || value < min || value > max) throw Error('Invalid scan measurement.')
  return value
}

function list(value, limit, project) {
  if (!Array.isArray(value) || value.length > limit) throw Error('Invalid scan geometry.')
  return value.map(project)
}

function point(p) {
  return pt(number(p?.x), number(p?.y))
}

function segment(raw) {
  if (!confidences.includes(raw?.confidence)) throw Error('Invalid scan confidence.')
  return { a: point(raw.a), b: point(raw.b), confidence: raw.confidence }
}

function shape(raw) {
  if (raw?.format !== 'sitefold-lidar' || raw.version !== 1 || raw.units !== 'm')
    throw Error('Choose a version 1 Sitefold room scan.')
  if (typeof raw.name !== 'string') throw Error('Invalid scan name.')
  const scan = {
    format: 'sitefold-lidar',
    version: 1,
    units: 'm',
    name: raw.name.trim().slice(0, 100) || 'Captured room',
    floors: list(raw.floors, 1, (corners) => list(corners, 200, point)),
    walls: list(raw.walls, 200, (w) => ({
      ...segment(w),
      ...(w.height != null ? { height: number(w.height, 0) } : {}),
    })),
    openings: list(raw.openings, 300, (o) => {
      if (!openingTypes.includes(o?.type)) throw Error('Invalid scanned opening.')
      return { type: o.type, ...segment(o) }
    }),
    objects: list(raw.objects, 500, (o) => {
      if (!Object.hasOwn(furniture, o?.type) || !confidences.includes(o?.confidence)) return null
      return {
        type: o.type,
        ...point(o),
        w: number(o.w, 0, 10000),
        d: number(o.d, 0, 10000),
        angle: number(o.angle),
        confidence: o.confidence,
      }
    }).filter(Boolean),
  }
  if (raw.camera != null) scan.camera = readCameraRoom(raw.camera)
  if (raw.storey != null || raw.elevation != null) {
    if (!Number.isInteger(raw.storey) || raw.storey < 0 || raw.storey >= maxScans)
      throw Error('Invalid scan level.')
    scan.storey = raw.storey
    scan.elevation = number(raw.elevation, 0, 7 * maxScans)
  }
  return scan
}

// Rebuild the wire record field by field. Notes, images, project metadata and
// unknown properties never enter the transport, even as nested properties.
export function liveBundle(value) {
  if (value?.format !== 'sitefold-lidar-floor') return unpackScans([shape(value)])
  if (value.version !== 1 || typeof value.sharedFrame !== 'boolean')
    throw Error('Choose a version 1 Sitefold floor scan.')
  return unpackScans([packScans(list(value.scans, maxScans, shape), value.sharedFrame)])
}

export function encodeLiveBundle(value) {
  const bundle = liveBundle(value)
  const json = JSON.stringify(bundle)
  const bytes = text.encode(json)
  if (bytes.length > maxLiveBytes) throw Error('Live scans are limited to 1 MB per capture.')
  return { bundle, json, bytes }
}

export function decodeLiveBundle(bytes) {
  if (!bytes.length || bytes.length > maxLiveBytes) throw Error('Invalid live scan size.')
  return encodeLiveBundle(JSON.parse(decoder.decode(bytes)))
}

export function liveRoomBundle(rooms, { sharedFrame = true } = {}) {
  return packScans(
    list(rooms, maxScans, (room) => ({
      format: 'sitefold-lidar',
      version: 1,
      units: 'm',
      name: room.name,
      floors: [room.points],
      walls: edges(room.points).map(([a, b]) => ({ a, b, height: room.height, confidence: 'high' })),
      openings: room.openings.map((o) => {
        const [a, b] = openingLine(room, o)
        return { a, b, type: o.type, confidence: 'high' }
      }),
      // Stairs are the only structural fixture in the editor room model.
      // Furnishing may be suggested by the editor and is not a measurement.
      objects: room.items.filter((o) => o.type === 'stairs').map((o) => ({ ...o, confidence: 'high' })),
    })),
    sharedFrame,
  )
}

export function previewLiveBundle(bundle) {
  const world = bundle.sharedFrame
  const storey = bundle.scans[0].storey
  const scans = world ? bundle.scans.filter((s) => s.storey === storey) : bundle.scans.slice(0, 1)
  return scans.map((s) => parseLidar(s, { world, includeObjects: false }).room)
}
