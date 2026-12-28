import { mergeScans, maxScans } from './mergeScans.js'
import { newFloor, readProject } from './model.js'
import { roomError } from './operations.js'

export function walkBuilding({ sharedFrame, scans }) {
  if (!sharedFrame || !Array.isArray(scans) || scans.length > maxScans)
    throw Error('Use one continuous building capture.')
  const levels = []
  for (const s of scans) {
    const { storey, elevation } = s
    if (
      !Number.isInteger(storey) ||
      storey < 0 ||
      storey > levels.length ||
      !Number.isFinite(elevation)
    )
      throw Error('The saved storey sequence is incomplete.')
    if (storey === levels.length) {
      const prev = levels.at(-1)
      const rise = elevation - (prev?.elevation ?? 0)
      if (!prev ? elevation !== 0 : rise < 1.8 - 1e-6 || rise > 7 + 1e-6)
        throw Error('Check the measured floor heights.')
      levels.push({ elevation, scans: [] })
    }
    const level = levels[storey]
    if (level.elevation !== elevation) throw Error('Each storey must have one elevation.')
    level.scans.push(s)
  }
  if (levels.length < 2) throw Error('Select the complete building capture.')
  const warnings = []
  const floors = levels.map(({ scans, elevation }, i) => {
    const result = mergeScans(scans, { sharedFrame: true, keepOrigin: true })
    const rooms = [...result.rooms]
    for (const j of result.unplaced) {
      const r = result.reports[j].room
      if (roomError(r, rooms))
        throw Error(
          'Overlapping measurements on floor ' +
            (i + 1) +
            ' near ' +
            r.name +
            '. Open Review individual rooms to save and exclude one reading.',
        )
      rooms.push(r)
    }
    const floor = newFloor(i ? 'Floor ' + (i + 1) : 'Ground floor', rooms)
    if (result.unplaced.length)
      warnings.push(
        floor.name +
          ' · ' +
          result.unplaced.length +
          ' rooms retained at tracked positions without a wall match.',
      )
    if (result.joins.some((j) => j.review))
      warnings.push(floor.name + ' · Check the shared walls and doors before using this plan.')
    for (const report of result.reports)
      for (const issue of report.warnings) warnings.push(floor.name + ' · ' + issue)
    if (i + 1 < levels.length) {
      floor.rise = Math.min(7, Math.max(1.8, levels[i + 1].elevation - elevation))
      if (rooms.some((r) => r.height > floor.rise + 0.01))
        warnings.push(
          floor.name + ' · Ceiling exceeds the measured rise. Check ceiling heights and floor spacing.',
        )
    }
    return floor
  })
  readProject({ floors })
  return { floors, warnings: [...new Set(warnings)] }
}
