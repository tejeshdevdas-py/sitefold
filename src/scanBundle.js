import { parseLidar } from './lidar.js'
import { maxScans } from './mergeScans.js'

export function packScans(scans, sharedFrame = false) {
  return { format: 'sitefold-lidar-floor', version: 1, sharedFrame, scans }
}

export function unpackScans(documents) {
  if (!Array.isArray(documents) || !documents.length) throw Error('Select at least one Sitefold scan.')
  const scans = []
  let sharedFrame = false
  for (const data of documents) {
    if (data?.format === 'sitefold-lidar-floor') {
      if (
        data.version !== 1 ||
        typeof data.sharedFrame !== 'boolean' ||
        !Array.isArray(data.scans) ||
        !data.scans.length ||
        data.scans.length > maxScans
      )
        throw Error('Invalid Sitefold floor scan. Choose a version 1 file with up to 12 rooms.')
      if (data.sharedFrame && documents.length !== 1)
        throw Error('Open a connected floor scan on its own to keep the tracked positions.')
      sharedFrame = data.sharedFrame
      scans.push(...data.scans)
    } else scans.push(data)
    if (scans.length > maxScans) throw Error('Choose up to 12 scans at a time.')
  }
  const seen = new Set()
  for (const [i, scan] of scans.entries()) {
    try {
      parseLidar(scan)
    } catch (e) {
      throw Error(scans.length > 1 ? 'Room ' + (i + 1) + ' · ' + e.message : e.message)
    }
    const key = JSON.stringify([
      sharedFrame ? scan.storey : null,
      scan.name,
      scan.floors,
      scan.walls,
      scan.openings,
      scan.objects,
    ])
    if (seen.has(key))
      throw Error('The same scan was selected twice. Remove the duplicate and try again.')
    seen.add(key)
  }
  return packScans(scans, sharedFrame)
}

export async function readScans(files) {
  const list = [...files]
  if (list.length > maxScans) throw Error('Choose up to 12 scans at a time.')
  const data = []
  for (const f of list) {
    if (f.size > 2 * 1024 * 1024) throw Error('Choose a scan under 2 MB.')
    try {
      data.push(JSON.parse(await f.text()))
    } catch {
      throw Error('Unreadable JSON in ' + f.name + '. Choose a Sitefold room scan.')
    }
  }
  return unpackScans(data)
}
