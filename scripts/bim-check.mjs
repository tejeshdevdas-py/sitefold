import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { exportIFC } from '../src/cadIfc.js'
import { item, newFloor, room } from '../src/model.js'
import { pt, rect } from '../src/geometry.js'

export function bimExample() {
  const opening = (id, type, edge, t, width) => ({ id, type, edge, t, width })
  const fixture = (id, ...args) => ({ ...item(...args), id })
  const studio = {
    ...room('office', rect(0, 0, 4, 6), 'Studio'),
    id: 'studio',
    height: 3,
    openings: [
      opening('north-window', 'window', 0, 0.5, 1.4),
      opening('shared-door', 'door', 1, 0.27, 0.9),
    ],
    items: [
      fixture('desk', 'desk', 2.8, 4, 35),
      { ...fixture('stairs', 'stairs', 1.2, 3.8, 90, 2.8, 0.9), stairRole: 'up' },
    ],
  }
  const kitchen = {
    ...room('kitchen', rect(4, 0, 3, 3), 'Kitchen'),
    id: 'kitchen',
    openings: [opening('north-entry', 'passage', 0, 0.5, 0.8)],
    items: [fixture('sink', 'sink', 6.4, 0.55), fixture('cooker', 'stove', 6.4, 1.5)],
  }
  const hall = { ...room('hall', rect(4, 3, 3, 3), 'Hall'), id: 'hall', height: 2.9 }
  const upper = {
    ...room('office', [pt(0, 0), pt(5, 0), pt(5, 2), pt(4, 2), pt(4, 6), pt(0, 6)], 'Workshop'),
    id: 'workshop',
    items: [{ ...fixture('landing', 'stairs', 1.2, 3.8, 90, 2.8, 0.9), stairRole: 'down' }],
  }
  return {
    id: 'sitefold-bim-example',
    name: 'Sitefold BIM example',
    floors: [
      { ...newFloor('Ground floor', [studio, kitchen, hall]), id: 'ground', rise: 3.25 },
      { ...newFloor('First floor', [upper]), id: 'upper' },
    ],
  }
}

function main() {
  const project = bimExample()
  const first = exportIFC(project)
  const renamed = {
    ...project,
    name: 'Renamed project',
    floors: project.floors.map((floor) => ({
      ...floor,
      name: floor.name + ' updated',
      rooms: [...floor.rooms].reverse().map((room) => ({ ...room, name: room.name + ' updated' })),
    })),
  }
  const second = exportIFC(renamed)
  if (process.argv[2]) {
    writeFileSync(process.argv[2], first)
    return
  }
  const tmp = mkdtempSync(join(tmpdir(), 'sitefold-bim-'))
  try {
    const original = join(tmp, 'original.ifc')
    const repeat = join(tmp, 'repeat.ifc')
    writeFileSync(original, first)
    writeFileSync(repeat, second)
    const checker = fileURLToPath(new URL('./bim-validate.py', import.meta.url))
    const result = spawnSync(process.env.PYTHON || 'python', [checker, original, repeat], {
      stdio: 'inherit',
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
