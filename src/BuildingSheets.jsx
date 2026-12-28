import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { bounds, lengthText } from './geometry.js'
import { physicalBuilding } from './bimModel.js'
import { buildingDrawing, cutAxes, directions, drawingSVG } from './bimDrawings.js'
import { download } from './storage.js'
import './bimSheets.css'

const svgURL = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)

function CutPlan({ floor, axis, coordinate, extent }) {
  const box = floor?.rooms.length ? bounds(floor.rooms.flatMap((r) => r.points)) : extent
  const w = Math.max(box.w, 0.1)
  const d = Math.max(box.d, 0.1)
  const margin = Math.max(w, d) * 0.11
  const across = axis === 'EW'
  const a = across ? { x: box.x - margin / 2, y: coordinate } : { x: coordinate, y: box.y - margin / 2 }
  const b = across ? { x: box.r + margin / 2, y: coordinate } : { x: coordinate, y: box.b + margin / 2 }
  const minX = Math.min(a.x, box.x) - margin
  const minY = Math.min(a.y, box.y) - margin
  const width = Math.max(b.x, box.r) + margin - minX
  const height = Math.max(b.y, box.b) + margin - minY
  return (
    <svg viewBox={[minX, minY, width, height].join(' ')} role="img" aria-label="Section line on plan">
      {floor?.rooms.map((r) => (
        <polygon
          key={r.id}
          points={r.points.map(({ x, y }) => x + ',' + y).join(' ')}
          fill={r.color || '#e5ece8'}
          stroke="#70867a"
          strokeWidth="1.1"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <line
        x1={a.x}
        y1={a.y}
        x2={b.x}
        y2={b.y}
        stroke="#087c68"
        strokeWidth="2"
        strokeDasharray="5 3"
        vectorEffect="non-scaling-stroke"
      />
      {[a, b].map(({ x, y }, i) => (
        <circle key={i} cx={x} cy={y} r={margin * 0.12} fill="#087c68" />
      ))}
    </svg>
  )
}

export default function BuildingSheets({ project, floor, units = 'm' }) {
  const model = useMemo(() => physicalBuilding(project.floors), [project.floors])
  const [mode, setMode] = useState('elevation')
  const [side, setSide] = useState('North')
  const [axis, setAxis] = useState('EW')
  const [positions, setPositions] = useState({ EW: 0.5, NS: 0.5 })
  const section = mode === 'section'
  const cut = cutAxes[axis]
  const low = model.extent[cut.min]
  const high = model.extent[cut.max]
  const coordinate = low + (high - low) * positions[axis]
  const title = section ? cut.name + ' section' : side + ' elevation'
  const plan = floor?.rooms.length ? floor : project.floors.find((f) => f.rooms.length)
  const caption = section
    ? 'Cut at ' +
      cut.coordinate.toUpperCase() +
      ' ' +
      lengthText(coordinate, units) +
      ' · looking ' +
      (axis === 'EW' ? 'north' : 'west')
    : 'Orthographic view · plan ' + side.toLowerCase()
  const drawing = useMemo(
    () => buildingDrawing(model, section ? { axis, coordinate } : { side }),
    [model, section, side, axis, coordinate],
  )
  const { svg, compactPreview, preview } = useMemo(() => {
    const options = { project: project.name, title, caption, units, isSection: section }
    const svg = drawingSVG(drawing, options)
    return {
      svg,
      preview: svgURL(svg),
      compactPreview: svgURL(drawingSVG(drawing, { ...options, compact: true })),
    }
  }, [drawing, project.name, title, caption, units, section])
  const cutHits = drawing.shapes.length > 0
  if (!model.hasGeometry)
    return <p className="sf-bim-empty">Draw a room or import a scan to create building sheets.</p>

  function save() {
    download(
      new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
      project.name + ' - ' + title + '.svg',
    )
  }
  return (
    <div className="sf-bim">
      <div className="sf-bim-toolbar">
        <div className="sf-bim-choice" role="group" aria-label="Sheet type">
          {[
            ['elevation', 'Elevations'],
            ['section', 'Sections'],
          ].map(([value, name]) => (
            <button
              type="button"
              key={value}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {name}
            </button>
          ))}
        </div>
        <button className="sf-secondary" type="button" onClick={save} disabled={!cutHits}>
          <Download size={15} /> Download SVG
        </button>
      </div>
      <div className="sf-bim-layout">
        <aside className="sf-bim-controls">
          <p className="sf-bim-message">
            Model assumptions include 120 mm walls, 135 mm slabs and standard opening heights. Check on
            site.
          </p>
          {section ? (
            <>
              <div className="sf-bim-choice" role="group" aria-label="Section direction">
                {Object.entries(cutAxes).map(([key, { name }]) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={axis === key}
                    onClick={() => setAxis(key)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <label className="sf-bim-slider">
                <span>
                  Cut position <output aria-hidden="true">{lengthText(coordinate, units)}</output>
                </span>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.001"
                  value={positions[axis]}
                  aria-valuetext={lengthText(coordinate, units)}
                  onChange={(e) => setPositions({ ...positions, [axis]: Number(e.target.value) })}
                />
              </label>
              <div className="sf-bim-plan">
                <CutPlan floor={plan} axis={axis} coordinate={coordinate} extent={model.extent} />
                <span>{plan?.name || 'Plan'}</span>
              </div>
              {!cutHits && (
                <p className="sf-bim-message" role="status">
                  Move the cut line onto the building.
                </p>
              )}
            </>
          ) : (
            <div className="sf-bim-choice" role="group" aria-label="Elevation side">
              {Object.keys(directions).map((name) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={name === side}
                  onClick={() => setSide(name)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </aside>
        <figure className="sf-bim-sheet">
          <picture>
            <source media="(max-width: 520px)" srcSet={compactPreview} />
            <img alt={title} src={preview} />
          </picture>
        </figure>
      </div>
    </div>
  )
}
