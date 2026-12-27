import { useMemo, useState, useRef, useEffect } from 'react'
import { Box, Download } from 'lucide-react'
import { buildingModel } from './building.js'
import { lengthText } from './geometry.js'
import { download } from './storage.js'
import { withoutTextures } from './exterior.js'
import { Modal } from './ui.jsx'
import './stairReview.css'

export default function BuildingDownload({ project, units, align, close }) {
  const [roof, include] = useState(true),
    [textures, embed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const cancelled = useRef(false)
  useEffect(
    () => () => {
      cancelled.current = true
    },
    [],
  )
  const { levels } = useMemo(() => buildingModel(project.floors), [project])
  const top = levels.at(-1)
  const count = levels.reduce((n, level) => n + level.stairs.length, 0)
  const disconnected =
    levels.length !== project.floors.length || levels.slice(0, -1).some((l) => !l.stairs.length)
  async function save() {
    setBusy(true)
    setError('')
    try {
      const { exportBuildingGLB } = await import('./buildingExport.js')
      if (cancelled.current) return
      const exterior = textures ? project.exterior : withoutTextures(project.exterior)
      const blob = await exportBuildingGLB(project.floors, { roof, exterior })
      if (cancelled.current) return
      download(blob, project.name + '.glb')
      close()
    } catch {
      setError('Could not generate the building. Save a project backup and retry.')
      setBusy(false)
    }
  }
  return (
    <Modal title="3D building · GLB" close={close}>
      <div className="sf-glb">
        <h3>
          <Box size={18} />
          {project.name}
        </h3>
        <div className="sf-delta">
          <span>
            Floors<b>{levels.length}</b>
          </span>
          <span>
            Stair flights<b>{count}</b>
          </span>
          <span>
            Top ceiling<b>{lengthText(top.elevation + top.height, units)}</b>
          </span>
        </div>
        <p>
          Exports every drawn floor at its actual elevation in metres, including walls, openings and
          furniture. Notes and field photos stay private.
        </p>
        {disconnected && (
          <div className="sf-stair-warn">
            Some levels have no connecting stairs. The file will keep their current positions.
            <button className="sf-link" disabled={busy} onClick={align}>
              Align by stairs
            </button>
          </div>
        )}
        <label>
          <input
            type="checkbox"
            checked={roof}
            disabled={busy}
            onChange={(e) => include(e.target.checked)}
          />
          {project.exterior?.version === 2
            ? 'Include mesh above the top ceiling'
            : project.exterior
              ? 'Include the reconstructed roof'
              : 'Include a flat roof over exposed rooms'}
        </label>
        {project.exterior && (
          <>
            <label>
              <input
                type="checkbox"
                checked={textures}
                disabled={busy}
                onChange={(e) => embed(e.target.checked)}
              />
              Embed exterior photos
            </label>
            <p>
              {textures
                ? 'Anyone with this file can extract the fitted photo textures. Check for faces, street numbers and reflections before sharing.'
                : 'The model will use plain materials unless you include the exterior photos.'}
            </p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="sf-secondary" onClick={close}>
            Cancel
          </button>
          <button className="sf-primary" disabled={busy} onClick={save}>
            <Download size={15} />
            {busy ? 'Building…' : 'Download GLB'}
          </button>
        </footer>
      </div>
    </Modal>
  )
}
