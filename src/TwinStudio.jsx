import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Download,
  FileUp,
  Footprints,
  Layers,
  LoaderCircle,
  Maximize,
  Minus,
  Plus,
  ScanLine,
  Shield,
  Sparkles,
} from 'lucide-react'
import { buildingModel, stack } from './building.js'
import { mountBuilding } from './buildingRenderer.js'
import { validateJpeg } from './exterior.js'
import { areaText, lengthText } from './geometry.js'
import { entrance } from './sceneGeometry.js'
import { download } from './storage.js'
import { meshMismatch } from './surveyMesh.js'
import {
  exportGaussians,
  importGaussians,
  MAX_SPLAT_BYTES,
  meshGaussians,
  SPLAT_STRIDE,
} from './twinData.js'
import { mountTwin } from './twinRenderer.js'
import SplatStudio from './SplatStudio.jsx'
import './twinStudio.css'

async function readAtlas(source) {
  if (!source) return null
  const image = new Image()
  image.src = validateJpeg(source, 4096)
  await image.decode()
  if (
    !image.naturalWidth ||
    !image.naturalHeight ||
    image.naturalWidth > 4096 ||
    image.naturalHeight > 4096
  )
    throw Error('The photo texture could not be decoded.')
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight))
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  canvas.width = canvas.height = 1
  return pixels
}

function measuredLines(level) {
  const values = []
  for (const room of level.floor.rooms) {
    const low = level.elevation + 0.015,
      high = level.elevation + room.height
    room.points.forEach((point, index) => {
      const next = room.points[(index + 1) % room.points.length]
      for (const y of [low, high]) values.push(point.x, y, point.y, next.x, y, next.y)
      values.push(point.x, low, point.y, point.x, high, point.y)
    })
  }
  return new Float32Array(values)
}

const toggle = (pressed) => ({ type: 'button', 'aria-pressed': pressed })
const walkActions = [
  { icon: ArrowUp, label: 'Move forward', x: 0, y: 1 },
  { icon: ArrowLeft, label: 'Step left', x: -1, y: 0 },
  { icon: ArrowDown, label: 'Move backward', x: 0, y: -1 },
  { icon: ArrowRight, label: 'Step right', x: 1, y: 0 },
]
const emptyLines = new Float32Array()
const yieldPaint = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))

export default function TwinStudio({ project, floor, units = 'm' }) {
  const mesh = project.exterior?.version === 2 ? project.exterior : null
  const floors = project.floors
  const hasRooms = floors.some((entry) => entry.rooms.length)
  const mismatch = useMemo(() => mesh && meshMismatch(mesh, floors), [mesh, floors])
  const [cloud, setCloud] = useState(null)
  const [training, setTraining] = useState(false)
  const [panel, setPanel] = useState(mesh || !hasRooms ? 'twin' : 'rooms')
  const [mode, setMode] = useState('orbit')
  const [up, setUp] = useState('Y')
  const [outlines, setOutlines] = useState(false)
  const [furnishings, setFurnishings] = useState(true)
  const [levelId, setLevelId] = useState(() => floor?.id ?? floor)
  const [busy, setBusy] = useState(mesh ? 'Sampling the photo mesh…' : '')
  const [error, setError] = useState('')
  const [graphicsError, setGraphicsError] = useState('')
  const viewport = useRef(null),
    fileInput = useRef(null),
    engine = useRef(null),
    sequence = useRef(0)

  const model = useMemo(() => buildingModel(floors), [floors])
  const level = model.levels.find((entry) => entry.floor.id === levelId) ?? model.levels[0]
  const roomsModel = useMemo(() => {
    if (furnishings) return model
    return buildingModel(
      floors.map((entry) => ({
        ...entry,
        rooms: entry.rooms.map((room) => ({
          ...room,
          items: room.items.filter((item) => item.type === 'stairs'),
        })),
      })),
    )
  }, [floors, furnishings, model])
  const canOverlay = (cloud?.kind === 'mesh' || cloud?.registered) && Boolean(level) && !mismatch
  const overlay = useMemo(
    () => (canOverlay && outlines ? measuredLines(level) : emptyLines),
    [canOverlay, level, outlines],
  )

  function dropError() {
    setError('')
    setGraphicsError('')
  }

  function showCloud(next) {
    setCloud(next)
    setPanel('twin')
    setMode('orbit')
    setUp('Y')
    setOutlines(false)
    setGraphicsError('')
  }

  async function loadMesh() {
    if (!mesh) return
    const id = ++sequence.current
    setBusy('Sampling the photo mesh…')
    dropError()
    try {
      await yieldPaint()
      if (sequence.current !== id) return
      const pixels = await readAtlas(mesh.atlas)
      if (sequence.current !== id) return
      showCloud(
        meshGaussians(mesh, pixels, window.matchMedia('(pointer: coarse)').matches ? 70_000 : 120_000),
      )
    } catch (problem) {
      if (sequence.current === id) setError(problem.message || 'The photo mesh could not be sampled.')
    } finally {
      if (sequence.current === id) setBusy('')
    }
  }

  useEffect(() => {
    if (mesh) loadMesh()
    return () => {
      sequence.current++
    }
  }, [mesh])

  useEffect(() => {
    const canvas = viewport.current
    if (!canvas || (panel === 'twin' && !cloud) || (panel === 'rooms' && !roomsModel.levels.length))
      return
    let viewer
    try {
      setGraphicsError('')
      if (panel === 'twin') viewer = mountTwin(canvas, cloud, setGraphicsError)
      else {
        viewer = mountBuilding(canvas, roomsModel, new Map(), null)
        if (!viewer) throw Error('This viewer needs WebGL 2.')
      }
      engine.current = viewer
      return () => {
        viewer.dispose()
        engine.current = null
      }
    } catch {
      setGraphicsError(
        panel === 'twin'
          ? 'The Gaussian viewer could not start. Check WebGL 2 or open a smaller file.'
          : 'The measured model needs WebGL 2.',
      )
    }
  }, [panel, cloud, roomsModel, training])

  useEffect(() => {
    if (panel !== 'rooms' || !level) return
    engine.current?.show(
      stack(roomsModel, { active: level.floor.id, isolated: true, gap: 0 }),
      level.floor.id,
      false,
      true,
    )
  }, [panel, level, roomsModel, training])

  useEffect(() => {
    if (panel === 'twin') engine.current?.setLines(overlay)
  }, [panel, cloud, overlay, training])

  async function loadFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const id = ++sequence.current
    dropError()
    setBusy('Reading Gaussians…')
    try {
      if (!file.size || file.size > MAX_SPLAT_BYTES)
        throw Error('Choose a nonempty Gaussian file under 160 MB.')
      const buffer = await file.arrayBuffer()
      if (sequence.current !== id) return
      await yieldPaint()
      if (sequence.current === id) showCloud(importGaussians(buffer, file.name))
    } catch (problem) {
      if (sequence.current === id) setError(problem.message || 'The Gaussian file could not be opened.')
    } finally {
      if (sequence.current === id) setBusy('')
    }
  }

  function saveFile(format) {
    if (!cloud) return
    try {
      const name = cloud.kind === 'import' ? cloud.name.replace(/\.[^.]+$/, '') : project.name
      download(
        new Blob([exportGaussians(cloud.data, format, cloud.sh)], { type: 'application/octet-stream' }),
        name + '.' + format,
      )
    } catch {
      setError('The Gaussian export could not be created on this device.')
    }
  }

  function changePanel(next) {
    if (next === panel) return
    setMode('orbit')
    setUp('Y')
    setPanel(next)
  }

  function setOrbit() {
    setMode('orbit')
    engine.current?.reset()
  }

  function setWalk(room) {
    setMode('walk')
    let pose
    if (room && level) {
      const start = entrance(room)
      pose = {
        position: [start.x, level.elevation + Math.min(1.58, room.height * 0.86), start.y],
        yaw: -start.yaw,
      }
    }
    engine.current?.walk(pose)
    viewport.current?.focus({ preventScroll: true })
  }

  if (training)
    return (
      <SplatStudio
        mesh={mesh}
        atlas={readAtlas}
        back={() => {
          setTraining(false)
          setMode('orbit')
          setUp('Y')
        }}
        open={(result) => {
          setTraining(false)
          showCloud(result)
        }}
      />
    )
  const source = cloud?.kind === 'mesh' ? 'Project photo mesh' : cloud?.name || 'Gaussian file'
  const inTwin = panel === 'twin'
  const showCanvas = inTwin ? Boolean(cloud) : hasRooms
  const interactive = showCanvas && !graphicsError
  return (
    <section className="sf-twin">
      <div className="sf-twin-top">
        <div className="sf-twin-segments" role="group" aria-label="Representation">
          <button {...toggle(inTwin)} onClick={() => changePanel('twin')}>
            <Sparkles size={16} /> Gaussian twin
          </button>
          <button {...toggle(!inTwin)} disabled={!hasRooms} onClick={() => changePanel('rooms')}>
            <Box size={16} /> Measured model
          </button>
        </div>
        <input
          hidden
          ref={fileInput}
          type="file"
          accept=".splat,.ply"
          aria-label="Gaussian file"
          onChange={loadFile}
        />
        <button
          type="button"
          className="sf-primary"
          disabled={Boolean(busy)}
          onClick={() => setTraining(true)}
        >
          <Sparkles size={16} /> Train splats
        </button>
        <button
          type="button"
          className="sf-secondary sf-twin-import"
          disabled={Boolean(busy)}
          onClick={() => fileInput.current?.click()}
        >
          <FileUp size={16} /> Open Gaussian file
        </button>
      </div>
      {(error || graphicsError) && (
        <p className="sf-twin-error" role="alert">
          {error || graphicsError}
        </p>
      )}
      <div className="sf-twin-grid">
        <div className={'sf-twin-viewport' + (!inTwin ? ' measured' : '')} aria-busy={Boolean(busy)}>
          {showCanvas && (
            <canvas
              key={panel}
              ref={viewport}
              tabIndex={0}
              aria-label={inTwin ? 'Gaussian twin viewport' : 'Measured model viewport'}
            />
          )}
          {!showCanvas && (
            <div className="sf-twin-empty">
              {busy ? <LoaderCircle className="sf-twin-spinner" size={29} /> : <ScanLine size={31} />}
              <strong>{busy || 'Open a Gaussian scan'}</strong>
              <p>
                {busy
                  ? 'Using the project texture and fitted surface.'
                  : 'Open a local .splat or Gaussian PLY, or merge a photo mesh into this project.'}
              </p>
            </div>
          )}
          {busy && showCanvas && (
            <div className="sf-twin-progress" role="status">
              <LoaderCircle className="sf-twin-spinner" size={16} /> {busy}
            </div>
          )}
          {interactive && (
            <>
              <div className="sf-twin-viewtop">
                {inTwin && (
                  <div className="sf-twin-navigation" role="group" aria-label="Camera mode">
                    <button {...toggle(mode === 'orbit')} onClick={setOrbit}>
                      <Box size={15} /> Orbit
                    </button>
                    <button {...toggle(mode === 'walk')} onClick={() => setWalk()}>
                      <Footprints size={15} /> Walk
                    </button>
                  </div>
                )}
                <div className="sf-twin-zoom" role="group" aria-label="Camera framing">
                  <button
                    type="button"
                    title="Zoom out"
                    aria-label="Zoom out"
                    onClick={() => engine.current?.zoom(1 / 1.24)}
                  >
                    <Minus size={17} />
                  </button>
                  <button
                    type="button"
                    title="Zoom in"
                    aria-label="Zoom in"
                    onClick={() => engine.current?.zoom(1.24)}
                  >
                    <Plus size={17} />
                  </button>
                  <button type="button" title="Fit view" aria-label="Fit view" onClick={setOrbit}>
                    <Maximize size={16} />
                  </button>
                </div>
              </div>
              {inTwin && mode === 'walk' && (
                <div className="sf-twin-walk" role="group" aria-label="Walk controls">
                  {walkActions.map(({ icon: Icon, label, x, y }) => (
                    <button
                      type="button"
                      key={label}
                      aria-label={label}
                      title={label}
                      onClick={() => engine.current?.move(x, y)}
                    >
                      <Icon size={16} />
                    </button>
                  ))}
                </div>
              )}
              <span className="sf-twin-hint">
                {inTwin && mode === 'walk'
                  ? 'Drag to look · WASD or arrows to move'
                  : 'Drag to orbit · Scroll or pinch to zoom'}
              </span>
            </>
          )}
        </div>

        <aside className="sf-twin-side">
          {inTwin ? (
            <>
              <div className="sf-twin-section">
                <h3>{cloud ? 'Source' : 'Gaussian input'}</h3>
                <p className="sf-twin-source" title={source}>
                  {source}
                </p>
                {cloud && (
                  <p className="sf-twin-count">
                    {(cloud.data.length / SPLAT_STRIDE).toLocaleString()} Gaussians
                  </p>
                )}
                {cloud?.kind === 'mesh' && (
                  <p className="sf-twin-detail">Color sampled from the project’s photo texture.</p>
                )}
                {cloud?.sh && (
                  <p className="sf-twin-detail">
                    View-dependent color · PLY preserves lighting. SPLAT stores the base color.
                  </p>
                )}
                {cloud?.kind === 'import' && (
                  <label className="sf-twin-field">
                    Up axis
                    <select
                      value={up}
                      onChange={(event) => {
                        setUp(event.target.value)
                        setMode('orbit')
                        engine.current?.up(event.target.value)
                      }}
                    >
                      {['Y', '-Y', 'Z', '-Z', 'X', '-X'].map((axis) => (
                        <option key={axis}>{axis}</option>
                      ))}
                    </select>
                  </label>
                )}
                {mesh && cloud?.kind !== 'mesh' && (
                  <button type="button" className="sf-link" disabled={Boolean(busy)} onClick={loadMesh}>
                    <Layers size={15} /> Use project photo mesh
                  </button>
                )}
              </div>
              {cloud && (
                <div className="sf-twin-section">
                  <h3>Export Gaussians</h3>
                  <div className="sf-twin-exports">
                    <button type="button" onClick={() => saveFile('splat')}>
                      <Download size={15} /> .splat
                    </button>
                    <button type="button" onClick={() => saveFile('ply')}>
                      <Download size={15} /> .ply
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="sf-twin-section">
              <h3>Measured cutaway</h3>
              <label className="sf-twin-check">
                <input
                  type="checkbox"
                  checked={!furnishings}
                  onChange={(event) => setFurnishings(!event.target.checked)}
                />
                Hide virtual furnishings
              </label>
              <p className="sf-twin-detail">This view uses editable walls and floor geometry.</p>
            </div>
          )}
          {level && (!inTwin || canOverlay) && (
            <div className="sf-twin-section">
              <h3>Measured rooms</h3>
              {model.levels.length > 1 && (
                <label className="sf-twin-field">
                  Floor
                  <select value={level.floor.id} onChange={(event) => setLevelId(event.target.value)}>
                    {model.levels.map(({ floor: entry }) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {inTwin && (
                <label className="sf-twin-check">
                  <input
                    type="checkbox"
                    checked={outlines}
                    onChange={(event) => setOutlines(event.target.checked)}
                  />
                  Show measured outlines
                </label>
              )}
              <p className="sf-twin-detail">
                {level.floor.rooms.length} rooms · {areaText(level.area, units)} ·{' '}
                {lengthText(level.height, units)} high
              </p>
              {inTwin && (
                <label className="sf-twin-field">
                  Walk from room
                  <select
                    value=""
                    onChange={(event) => {
                      const room = level.floor.rooms.find((entry) => entry.id === event.target.value)
                      if (room) setWalk(room)
                    }}
                    disabled={!interactive}
                  >
                    <option value="">Choose room</option>
                    {level.floor.rooms.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}
          {inTwin && cloud?.kind === 'mesh' && mismatch && (
            <p className="sf-twin-detail">
              The plan dimensions changed after mesh alignment. Review the fit in Photogrammetry to use
              measured outlines.
            </p>
          )}
          <p className="sf-twin-private">
            <Shield size={14} /> Files stay on this device.
          </p>
        </aside>
      </div>
    </section>
  )
}
