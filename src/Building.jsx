import { download } from './storage.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Camera,
  Focus,
  Layers,
  Maximize,
  Minus,
  Plus,
  House,
  Download,
  Building2,
  Images,
  Blend,
} from 'lucide-react'
import { areaText, factor, lengthText } from './geometry.js'
import { bounds } from './sceneGeometry.js'
import { buildingModel, stack } from './building.js'
import { mountBuilding, svgSnapshot } from './buildingRenderer.js'

const number = (level) => String(level.index + 1).padStart(2, '0')

function IsoBuilding({ current, IsoFloor, full, surface, active, select }) {
  const { x, y, w, d } = bounds(
    current.levels.flatMap(({ model, base, height }) =>
      model.points.flatMap((p) =>
        [base, base + (full ? height : 1.08)].map((z) => ({
          x: 0.88 * p.x - 0.475 * p.y,
          y: 0.32 * p.x + 0.6 * p.y - 0.74 * z,
        })),
      ),
    ),
  )
  const font = Math.max(w, d) / 38
  return (
    <svg
      className="sf-scene-iso"
      ref={surface}
      viewBox={[x - font * 4, y - font, w + font * 5, d + font * 2].join(' ')}
      aria-label="Isometric view of building"
    >
      {current.levels.map((l) => (
        <g
          key={l.floor.id}
          transform={'translate(0 ' + -0.74 * l.base + ')'}
          onClick={() => select(l.floor.id)}
        >
          <title>{l.floor.name}</title>
          <IsoFloor rooms={l.floor.rooms} walls={l.model.walls} full={full} />
          <g
            transform={
              'translate(' +
              (x - 2 * font) +
              ' ' +
              (0.32 * l.model.extent.cx + 0.6 * l.model.extent.cy) +
              ')'
            }
          >
            <circle r={font * 1.1} fill={active === l.floor.id ? '#087c68' : '#3e4f51'} />
            <text fontSize={font} fontFamily="Arial" y={font * 0.36} textAnchor="middle" fill="white">
              {number(l)}
            </text>
          </g>
        </g>
      ))}
    </svg>
  )
}

export default function Building({
  floors,
  floor,
  onFloor,
  onClose,
  units,
  tabs,
  IsoFloor,
  initiallyStacked,
  exterior,
  editExterior,
  alignStairs,
  exportBuilding,
}) {
  const model = useMemo(() => buildingModel(floors), [floors])
  const multi = model.levels.length > 1
  const [exploded, separate] = useState(multi && !initiallyStacked)
  const [spacing, setSpacing] = useState(model.gap)
  const [isolated, isolate] = useState(false)
  const [full, setFull] = useState(!!initiallyStacked)
  const [roof, setRoof] = useState(!!exterior)
  const [photos, showPhotos] = useState(true)
  const [fallback, setFallback] = useState(false)
  const [error, setError] = useState(false)
  const surface = useRef(),
    viewer = useRef(),
    labels = useRef(new Map())
  const select = (id) => onFloor?.(id)
  const active = floor.id
  const gap = exploded && multi ? spacing : 0
  const current = useMemo(() => stack(model, { active, isolated, gap }), [model, active, isolated, gap])
  useEffect(() => {
    if (fallback) return
    const canvas = surface.current
    const preview = () => setFallback(true)
    let handle
    try {
      handle = mountBuilding(canvas, model, labels.current, exterior)
    } catch (e) {
      console.warn('3D building unavailable', e)
    }
    if (!handle) {
      preview()
      return
    }
    viewer.current = handle
    canvas.addEventListener('webglcontextlost', preview)
    return () => {
      canvas.removeEventListener('webglcontextlost', preview)
      handle.dispose()
      viewer.current = null
    }
  }, [model, fallback, exterior])
  useEffect(() => {
    viewer.current?.show(current, active, full, isolated, roof && !exploded, photos)
  }, [current, active, full, isolated, roof, exploded, photos, exterior])
  function chooseLayout(explode) {
    if (explode !== exploded) setFull(!explode)
    separate(explode)
    isolate(false)
  }
  function pick(e) {
    const id = viewer.current?.pick(e.clientX, e.clientY)
    if (!id) return
    select(id)
    if (e.detail === 2 && multi) isolate(true)
  }
  async function snapshot() {
    setError(false)
    try {
      const blob = await (fallback ? svgSnapshot(surface.current) : viewer.current?.snapshot())
      if (!blob) throw Error('Empty image')
      download(blob, 'sitefold-building.png')
    } catch {
      setError(true)
    }
  }
  return (
    <div className="sf-scene sf-building">
      {fallback ? (
        <IsoBuilding {...{ current, IsoFloor, full, surface, active, select }} />
      ) : (
        <>
          <canvas
            ref={surface}
            tabIndex={0}
            onClick={pick}
            aria-label="Interactive building. Drag to orbit. Choose a floor or double-click to isolate it."
          />
          {model.levels.map((l) => (
            <button
              type="button"
              className="sf-storey"
              key={l.floor.id}
              aria-label={'Select ' + l.floor.name}
              title={
                l.floor.name + ' · ' + areaText(l.area, units) + ' · ' + lengthText(l.elevation, units)
              }
              ref={(node) => {
                if (node) labels.current.set(l.floor.id, node)
                else labels.current.delete(l.floor.id)
              }}
              aria-pressed={l.floor.id === active}
              onClick={() => select(l.floor.id)}
            >
              <strong>{number(l)}</strong>
              <span>
                {l.floor.name}
                <small>
                  {areaText(l.area, units)} · +{lengthText(l.elevation, units)}
                </small>
              </span>
              <i aria-hidden="true" />
            </button>
          ))}
        </>
      )}
      <div className="sf-scene-tools">
        <button type="button" aria-label="2D plan" title="Back to 2D plan" onClick={onClose}>
          <ArrowLeft size={16} /> <span>2D plan</span>
        </button>
        {tabs(fallback)}
        <button
          type="button"
          aria-pressed={full}
          aria-label={full ? 'Full walls' : 'Cutaway'}
          title="Toggle full-height walls"
          onClick={() => setFull((v) => !v)}
        >
          <Layers size={16} /> <span>{full ? 'Full walls' : 'Cutaway'}</span>
        </button>
      </div>
      <button
        className="sf-scene-shot"
        type="button"
        title="Save view as PNG"
        aria-label="Save view as PNG"
        onClick={snapshot}
      >
        <Camera size={17} />
      </button>
      <div className="sf-building-actions">
        <button
          type="button"
          aria-label={exterior?.version === 2 ? 'Photogrammetry' : 'Exterior photos'}
          title={exterior?.version === 2 ? 'Photogrammetry' : 'Exterior photos'}
          onClick={editExterior}
        >
          <Images size={16} /> <span>{exterior?.version === 2 ? 'Mesh' : 'Exterior'}</span>
        </button>
        {exterior && !fallback && (
          <button
            type="button"
            aria-label="Photo textures"
            title="Show or hide exterior photos"
            aria-pressed={photos && full}
            onClick={() => {
              if (!full) {
                setFull(true)
                showPhotos(true)
              } else showPhotos(!photos)
            }}
          >
            <Blend size={16} />
            <span>Textures</span>
          </button>
        )}
        <button
          type="button"
          aria-label="Align by stairs"
          title="Align by stairs"
          onClick={alignStairs}
        >
          <Building2 size={16} /> <span>Align by stairs</span>
        </button>
        {!fallback && (
          <button
            type="button"
            title={
              roof && full && !exploded && !isolated ? 'Hide roof' : 'Show roof on stacked building'
            }
            aria-label="Roof"
            aria-pressed={roof && full && !exploded && !isolated}
            onClick={() => {
              const show = !(roof && full && !exploded && !isolated)
              if (show) {
                chooseLayout(false)
                setFull(true)
              }
              setRoof(show)
            }}
          >
            <House size={16} /> <span>Roof</span>
          </button>
        )}
        <button type="button" aria-label="Export GLB" title="Export GLB" onClick={exportBuilding}>
          <Download size={16} /> <span>GLB</span>
        </button>
      </div>
      {error && (
        <div className="sf-scene-error" role="alert">
          Could not save this view. Try a smaller window.
        </div>
      )}
      {!fallback && (
        <div className="sf-scene-zoom">
          <button
            type="button"
            title="Zoom in"
            aria-label="Zoom in"
            onClick={() => viewer.current?.zoom(1.22)}
          >
            <Plus size={17} />
          </button>
          <button
            type="button"
            title="Zoom out"
            aria-label="Zoom out"
            onClick={() => viewer.current?.zoom(1 / 1.22)}
          >
            <Minus size={17} />
          </button>
          <button
            type="button"
            title="Reset view"
            aria-label="Reset view"
            onClick={() => viewer.current?.reset()}
          >
            <Maximize size={17} />
          </button>
        </div>
      )}
      <div className="sf-building-dock">
        {multi ? (
          <>
            <div className="sf-scene-tabs" role="group" aria-label="Building layout">
              <button
                type="button"
                aria-pressed={!exploded && !isolated}
                onClick={() => chooseLayout(false)}
              >
                Stacked
              </button>
              <button
                type="button"
                aria-pressed={exploded && !isolated}
                onClick={() => chooseLayout(true)}
              >
                Exploded
              </button>
            </div>
            <label className="sf-building-spacing">
              <span>
                Gap <b>{lengthText(isolated ? 0 : gap, units)}</b>
              </span>
              <input
                type="range"
                min={0}
                max={Math.ceil(Math.max(model.gap * 2, 8) * factor(units))}
                step={units === 'ft' ? 0.5 : 0.1}
                aria-label="Floor separation"
                aria-valuetext={lengthText(isolated ? 0 : gap, units)}
                disabled={isolated}
                value={(isolated ? 0 : gap) * factor(units)}
                onChange={(e) => {
                  const value = Number(e.target.value) / factor(units)
                  if (value > 0) setSpacing(value)
                  chooseLayout(value > 0)
                }}
              />
            </label>
            <div className="sf-building-focus">
              <select
                aria-label="Building floor"
                value={active}
                onChange={(e) => select(e.target.value)}
              >
                {[...model.levels].reverse().map((l) => (
                  <option key={l.floor.id} value={l.floor.id}>
                    {number(l)} · {l.floor.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Isolate floor"
                aria-pressed={isolated}
                title={isolated ? 'Show all floors' : 'Isolate floor'}
                onClick={() => isolate((v) => !v)}
              >
                <Focus size={16} /> <span>{isolated ? 'Show all' : 'Isolate'}</span>
              </button>
            </div>
          </>
        ) : (
          <span>Draw rooms on another floor to see the stack.</span>
        )}
      </div>
      {fallback && (
        <div className="sf-building-note">
          {exterior
            ? 'Enable WebGL 2 to see exterior photos and roof. GLB export is available.'
            : 'Isometric preview · Enable WebGL 2 to orbit'}
        </div>
      )}
    </div>
  )
}
