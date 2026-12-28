import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Aperture,
  Box,
  Check,
  Download,
  FileUp,
  Layers,
  LoaderCircle,
  Monitor,
  ScanLine,
  Smartphone,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { Modal } from './ui.jsx'
import { download } from './storage.js'
import { buildingModel, stack } from './building.js'
import { mountBuilding } from './buildingRenderer.js'
import { engine, reconstruct } from './reconstruct.js'
import { identity, meshMismatch, reconstructionMode } from './surveyMesh.js'
import { readExterior } from './exterior.js'
import { nativePhotos } from './native.js'
import {
  reconstructOnDevice,
  canAutoMerge,
  hasCapture,
  discardCapture,
  watchCapture,
} from './onDevice.js'
import './photogrammetry.css'

const release = 'https://github.com/tejeshdevdas-py/sitefold/releases/download/v0.11.0/'
const guide = 'https://github.com/tejeshdevdas-py/sitefold/blob/v0.11.0/photogrammetry/README.md'

function Preview({ floors, mesh, matrix }) {
  const canvas = useRef(),
    handle = useRef()
  const [lines, toggle] = useState(true),
    [failed, fail] = useState(false)
  useEffect(() => {
    try {
      const model = buildingModel(floors)
      const active = model.levels[0].floor.id
      const viewer = mountBuilding(canvas.current, model, new Map(), mesh, true)
      if (!viewer) throw Error()
      handle.current = viewer
      viewer.show(stack(model, { active, isolated: false, gap: 0 }), active, true, false, true, true)
      return () => {
        viewer.dispose()
        handle.current = null
      }
    } catch {
      fail(true)
    }
  }, [floors, mesh])
  useEffect(() => {
    handle.current?.review(matrix, lines)
  }, [matrix, lines, mesh])
  return (
    <div className="sf-pg-preview">
      {failed ? (
        <span>Enable WebGL 2 to inspect this model before merging.</span>
      ) : (
        <>
          <canvas ref={canvas} aria-label="Orbit the reconstructed mesh" tabIndex={0} />
          <button aria-pressed={lines} onClick={() => toggle(!lines)}>
            <Layers size={15} />
            Measured walls
          </button>
          <small>Drag to orbit · Scroll to zoom</small>
        </>
      )}
    </div>
  )
}

function Review({ mesh, project, apply, back }) {
  const { stats, detail } = mesh
  const native = stats.source === 'realitykit' || stats.source === 'sitefold'
  const [candidate, select] = useState(0),
    [shift, setShift] = useState([0, 0, 0]),
    [ok, confirm] = useState(false)
  const choices = [mesh.matrix, ...mesh.alternatives]
  if (!mesh.matrix.every((x, i) => x === identity[i])) choices.push(identity)
  const matrix = [...choices[candidate]]
  shift.forEach((v, i) => {
    matrix[3 + i * 4] += Number(v) / 100
  })
  const alarms = [...mesh.warnings]
  if (meshMismatch(mesh, project.floors))
    alarms.unshift(
      'This plan has different dimensions or coordinates. Check that the mesh belongs to this project.',
    )
  if (stats.confidence < 0.6)
    alarms.push('Low alignment confidence. Check wall positions and orientation.')
  if (!alarms.length && mesh.alternatives.length)
    alarms.push('More than one orientation fits the plan.')
  const ready = (!alarms.length || ok) && shift.every((n) => n !== '' && Math.abs(Number(n)) <= 500)
  const result = { ...mesh, matrix }
  return (
    <>
      <div className="sf-pg-grid">
        <Preview floors={project.floors} mesh={mesh} matrix={matrix} />
        <div className="sf-pg-controls">
          <h3>Check the alignment</h3>
          <dl>
            {[
              native
                ? ['Accepted photos', stats.accepted + ' / ' + stats.photos]
                : ['Registered views', stats.cameras + ' / ' + stats.photos],
              ...(detail?.reprojection != null
                ? [['Camera fit · RMS error', detail.reprojection.toFixed(2) + ' px']]
                : []),
              [detail ? 'Preview triangles' : 'Mesh triangles', stats.triangles.toLocaleString()],
              ...(detail
                ? [
                    ['Detailed triangles', detail.triangles.toLocaleString()],
                    ['Largest image', detail.maxWidth + ' × ' + detail.maxHeight],
                    ['Processed pixels', (detail.pixels / 1e6).toFixed(1) + ' MP'],
                    ['Model on capture device', detail.id.slice(0, 8)],
                  ]
                : []),
              ['Initial wall fit · median gap', (100 * stats.residual).toFixed(1) + ' cm'],
              native
                ? ['Reconstruction', detail ? reconstructionMode(detail) : 'On device']
                : ['Voxel size', (100 * stats.voxel).toFixed(1) + ' cm'],
            ].map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {detail?.reprojection != null && (
            <small>
              Camera fit measures how closely matching points line up across photos sampled at up to
              1,600 px on the long side. Lower is better.
            </small>
          )}
          {choices.length > 1 && (
            <label>
              Orientation
              <select
                value={candidate}
                onChange={(e) => {
                  select(Number(e.target.value))
                  confirm(false)
                }}
              >
                {choices.map((_, i) => (
                  <option key={i} value={i}>
                    {i ? 'Alternative ' + i : 'Current fit'}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="sf-pg-offsets">
            {['Across', 'Height', 'Depth'].map((name, i) => (
              <label key={name}>
                {name} (cm)
                <input
                  type="number"
                  step="1"
                  min="-500"
                  max="500"
                  value={shift[i]}
                  onChange={(e) => {
                    setShift(shift.map((x, j) => (i === j ? e.target.value : x)))
                    confirm(false)
                  }}
                />
              </label>
            ))}
          </div>
          {alarms.length > 0 && (
            <div className="sf-pg-alert">
              {alarms.map((a, i) => (
                <p key={i}>{a}</p>
              ))}
              <label>
                <input type="checkbox" checked={ok} onChange={(e) => confirm(e.target.checked)} />I
                checked the fit and orientation.
              </label>
            </div>
          )}
          <p>
            Inspect the entrance, roof edges and openings. Gaps can remain where photos had poor
            coverage.
          </p>
          {detail && (
            <small>
              Export the detailed model from the capture device using Export GLB. Backups and mesh files
              include the preview.
            </small>
          )}
          <button
            className="sf-link"
            onClick={() =>
              download(
                new Blob([JSON.stringify(result)], { type: 'application/json' }),
                project.name + '.sfmesh',
              )
            }
          >
            <Download size={14} />{' '}
            {detail ? 'Save preview mesh with textures' : 'Save mesh with textures'}
          </button>
        </div>
      </div>
      <footer>
        <button className="sf-secondary" onClick={back}>
          <RotateCcw size={15} /> New set
        </button>
        {project.exterior?.version === 2 && (
          <button className="sf-link" onClick={() => apply(null)}>
            <Trash2 size={15} />
            Remove mesh
          </button>
        )}
        <button className="sf-primary" disabled={!ready} onClick={() => apply(result)}>
          <Check size={16} />
          Merge with interior
        </button>
      </footer>
    </>
  )
}

export default function Photogrammetry({ project, close, apply, backup, scan }) {
  const [mesh, accept] = useState(project.exterior?.version === 2 ? project.exterior : null)
  const [files, choose] = useState([]),
    [quality, setQuality] = useState('standard')
  const [error, warn] = useState(''),
    [busy, progress] = useState('')
  const abort = useRef(),
    photos = useRef(),
    input = useRef()
  const local = !!engine()
  const cached = useSyncExternalStore(watchCapture, () => hasCapture(project))
  const ready = project.floors.some((f) => f.rooms.length)
  useEffect(() => () => abort.current?.abort(), [])
  async function capture(retry = false) {
    const controller = (abort.current = new AbortController())
    progress(retry ? 'Retrying alignment…' : 'Opening on-device capture…')
    warn('')
    try {
      const result = await reconstructOnDevice(project, progress, controller.signal, retry)
      if (!result || controller.signal.aborted) return
      if (canAutoMerge(result) && !meshMismatch(result, project.floors)) apply(result)
      else accept(result)
    } catch (error) {
      if (!controller.signal.aborted) warn(error?.message || String(error))
    } finally {
      progress('')
    }
  }
  async function build() {
    const controller = (abort.current = new AbortController())
    progress('Reading photos on this computer…')
    warn('')
    try {
      const data = await reconstruct(files, project.floors, quality, progress, controller.signal)
      if (!controller.signal.aborted) {
        accept(data)
        choose([])
      }
    } catch (error) {
      if (!controller.signal.aborted) warn(error.message)
    } finally {
      progress('')
    }
  }
  async function load(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    warn('')
    try {
      if (file.size > 38 * 1024 ** 2) throw Error()
      const data = JSON.parse(await file.text())
      if (data.version !== 2) throw Error()
      accept(readExterior(data))
    } catch {
      warn(
        'Choose a .sfmesh file from Sitefold photogrammetry. Open complete projects with Import backup.',
      )
    }
  }
  return (
    <Modal title="Photogrammetry" close={close}>
      <div className="sf-pg">
        {mesh && ready ? (
          <Review {...{ project, mesh, apply }} back={() => accept(null)} />
        ) : busy ? (
          <div className="sf-pg-progress" role="status">
            <LoaderCircle size={34} />
            <h3>{busy}</h3>
            <p>Processing locally. Leave this window open. Larger sets can take several minutes.</p>
            <button className="sf-secondary" onClick={() => abort.current?.abort()}>
              Cancel reconstruction
            </button>
          </div>
        ) : (
          <>
            <div className="sf-pg-grid">
              <div className="sf-pg-intro">
                <div className="sf-pg-chip">
                  {nativePhotos ? <Smartphone size={16} /> : <Monitor size={15} />}
                  {nativePhotos
                    ? 'On this device'
                    : local
                      ? 'Desktop engine connected'
                      : 'Desktop processing'}
                </div>
                <h3>Reconstruct from overlapping photos</h3>
                <p>
                  Capture all sides from different positions and heights. Include the ground, roof,
                  dormers and both sides of projecting balconies. Aim for 70–80% overlap. Keep the
                  camera upright.
                </p>
                {nativePhotos ? (
                  <>
                    {error && (
                      <p role="alert" className="sf-pg-alert">
                        {error}
                      </p>
                    )}
                    {ready && cached && (
                      <>
                        <small>
                          This mesh is kept in memory for 10 minutes. Check the measured rooms and floor
                          heights, then return here to try again.
                        </small>
                        <button className="sf-primary" onClick={() => capture(true)}>
                          <RotateCcw size={17} /> Retry alignment
                        </button>
                        <button
                          className="sf-link"
                          onClick={() => {
                            discardCapture()
                            warn('')
                          }}
                        >
                          Discard capture
                        </button>
                      </>
                    )}
                    {ready ? (
                      <button
                        className={cached ? 'sf-secondary' : 'sf-primary'}
                        onClick={() => capture()}
                      >
                        <Aperture size={17} />
                        Reconstruct on device
                      </button>
                    ) : (
                      <button className="sf-primary" onClick={scan}>
                        <ScanLine size={17} />
                        Scan the interior first
                      </button>
                    )}
                    <small>
                      Choose Original resolution for fine roof and balcony details. Compact uses photos
                      up to 1,600 px on the long side for both geometry and textures. Keep Sitefold open
                      during reconstruction.
                    </small>
                  </>
                ) : local ? (
                  <>
                    <input
                      hidden
                      ref={photos}
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp,image/tiff,image/heic,image/heif,.heic,.heif"
                      onChange={(e) => {
                        choose([...e.target.files])
                        warn('')
                        e.target.value = ''
                      }}
                    />
                    <button
                      disabled={!ready}
                      className="sf-secondary"
                      onClick={() => photos.current.click()}
                    >
                      <Aperture size={16} />
                      {files.length ? files.length + ' photos · Change' : 'Choose photo set'}
                    </button>
                    <small>6–120 images · JPEG, HEIC, PNG, WebP or TIFF</small>
                    <label>
                      Reconstruction detail
                      <select value={quality} onChange={(e) => setQuality(e.target.value)}>
                        <option value="draft">Draft · 768 px</option>
                        <option value="standard">Standard · 1024 px</option>
                        <option value="fine">Fine · 1536 px</option>
                      </select>
                    </label>
                    <button disabled={!ready || !files.length} className="sf-primary" onClick={build}>
                      <Box size={16} />
                      Reconstruct and align
                    </button>
                  </>
                ) : (
                  <>
                    <p>
                      The Sitefold app for iOS and iPadOS 17 or later can reconstruct photos on the
                      device. For desktop processing, run the local engine with Python and import your
                      project backup there.
                    </p>
                    <a className="sf-primary" href={release + 'Sitefold-Desktop.zip'}>
                      <Download size={16} />
                      Download desktop engine
                    </a>
                    <a href={guide} target="_blank" rel="noreferrer">
                      Setup and capture guide
                    </a>
                  </>
                )}
              </div>
              <div className="sf-pg-controls">
                <h3>{project.name}</h3>
                <p>
                  {ready
                    ? 'The measured walls set the scale. Check floor heights and stair alignment before building.'
                    : 'Scan, import or draw the interior before aligning a photo mesh.'}
                </p>
                <button className="sf-link" onClick={backup}>
                  <Download size={15} />
                  Save project backup
                </button>
                <hr />
                {nativePhotos && (
                  <>
                    <h3>Automatic alignment</h3>
                    <p>
                      Clear matches merge into this project automatically. You can undo the merge. If
                      the fit is uncertain, check the wall overlay before applying it.
                    </p>
                  </>
                )}
                {!nativePhotos && <h3>Already processed?</h3>}
                <p>Open a .sfmesh file to review the alignment with your measured interior.</p>
                <input ref={input} hidden type="file" accept=".sfmesh" onChange={load} />
                <button
                  disabled={!ready}
                  className="sf-secondary"
                  onClick={() => input.current.click()}
                >
                  <FileUp size={16} />
                  Import mesh
                </button>
                <small>Mesh files and project backups contain photo textures. Keep them private.</small>
                {!nativePhotos && (
                  <a href={release + 'Rowan-House.sitefold'}>Download example for Import backup</a>
                )}
              </div>
            </div>
            {error && !nativePhotos && (
              <p role="alert" className="sf-pg-alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
