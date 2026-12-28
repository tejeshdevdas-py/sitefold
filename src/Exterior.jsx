import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Box,
  ChevronDown,
  ImagePlus,
  Images,
  RefreshCw,
  RotateCw,
  Scan,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Modal, Field } from './ui.jsx'
import { captureLabel } from './native.js'
import { lengthText } from './geometry.js'
import {
  exteriorFrame,
  facadeBearing,
  sides,
  sideTitle,
  axisWidth,
  normalizeAngle,
  fitRoof,
} from './exterior.js'
import {
  loadElevations,
  samplePhotos,
  bakeExterior,
  evidence,
  reopen,
  roofDetail,
} from './exteriorPhotos.js'
import { alderHouse } from './exteriorExample.js'
import ElevationEditor from './ElevationEditor.jsx'
import sheet from '../docs/alder-house.webp'
import './exterior.css'

function Footprint({ floor, frame, side, angle }) {
  const { x, y, w, d } = frame
  const gap = Math.max(w, d) * 0.13
  const sidesPath = {
    front: [x, y + d, w, 0],
    right: [x + w, y, 0, d],
    left: [x, y, 0, d],
    back: [x, y, w, 0],
  }
  const [a, b, u, v] = sidesPath[side]
  return (
    <svg
      viewBox={[x - gap, y - gap, w + gap * 2, d + gap * 2].join(' ')}
      aria-label={sideTitle(side) + ' side of the plan'}
      role="img"
    >
      <g transform={'rotate(' + -angle + ')'} fill="#dbeae7" stroke="#59847c" strokeWidth="1">
        {floor.rooms.map((r) => (
          <polygon
            key={r.id}
            vectorEffect="non-scaling-stroke"
            points={r.points.map((p) => p.x + ',' + p.y).join(' ')}
          />
        ))}
      </g>
      <line
        x1={a}
        y1={b}
        x2={a + u}
        y2={b + v}
        stroke="#b65c19"
        strokeWidth="4"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function RoofFields({ roof, change, auto, units, upload }) {
  return (
    <div className="sf-ext-fields">
      <div className="sf-ext-title">
        <h3>Roof</h3>
        <button className="sf-link" onClick={auto}>
          <RefreshCw size={13} />
          Fit from photos
        </button>
      </div>
      <div className="sf-ext-types" role="group" aria-label="Roof shape">
        {['flat', 'gable', 'hip'].map((type, i) => (
          <button
            key={type}
            onClick={() => change({ type, rise: i ? roof.rise || 1.5 : 0 })}
            aria-pressed={type === roof.type}
          >
            <svg
              width="26"
              height="19"
              viewBox="0 0 26 19"
              fill="none"
              stroke="currentColor"
              strokeLinejoin="round"
              strokeWidth="1.5"
            >
              <path d="M4 10V17H22V10" />
              <path
                d={['M1 7H25V10H1Z', 'M1 10L13 2L25 10', 'M1 10L8 3H18L25 10ZM8 3L6 10M18 3L20 10'][i]}
              />
            </svg>
            {sideTitle(type)}
          </button>
        ))}
      </div>
      <div className="sf-pair">
        {roof.type !== 'flat' && (
          <Field
            label="Roof rise"
            unit={units}
            value={roof.rise}
            min={0.05}
            max={50}
            onChange={(rise) => change({ rise })}
          />
        )}
        <Field
          label="Overhang"
          unit={units}
          value={roof.overhang}
          min={0}
          max={2}
          onChange={(overhang) => change({ overhang })}
        />
      </div>
      {roof.type !== 'flat' && (
        <label>
          Ridge direction
          <select value={roof.axis} onChange={(e) => change({ axis: e.target.value })}>
            <option value="x">Left to right</option>
            <option value="y">Front to back</option>
          </select>
        </label>
      )}
      {roof.type === 'hip' && (
        <label>
          Hip inset · {Math.round(100 * roof.hip)}% per end
          <input
            type="range"
            min="0.04"
            max="0.5"
            step="0.01"
            value={roof.hip}
            onChange={(e) => change({ hip: Number(e.target.value) })}
          />
        </label>
      )}
      <div className="sf-ext-detail">
        {roof.src && <img src={roof.src} alt="Roof texture" />}
        <button className="sf-link" onClick={upload}>
          <ImagePlus size={15} />
          {roof.src ? 'Replace roof texture' : 'Add roof texture'}
        </button>
        {roof.src && (
          <button aria-label="Remove roof texture" onClick={() => change({ src: undefined })}>
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  )
}

function Survey({ project, units, close, apply, scan, multiView }) {
  const [demo, selectDemo] = useState(null)
  const source = demo || project
  const existing = project.exterior
  const [photos, setPhotos] = useState(() => reopen(existing))
  const [side, select] = useState(() => Object.keys(photos)[0] || 'front')
  const [angle, bearing] = useState(() => existing?.angle ?? facadeBearing(project.floors))
  const [manual, setRoof] = useState(existing?.roof || null)
  const [error, setError] = useState('')
  const [busy, working] = useState('')
  const [approved, approve] = useState(false)
  const input = useRef(),
    slot = useRef(''),
    active = useRef(true)
  const frame = useMemo(() => exteriorFrame(source.floors, angle), [source, angle])
  const current = photos[side]
  const entries = Object.entries(photos)
  const count = entries.length
  const empty = sides.filter((s) => !photos[s])
  const fit = useMemo(() => fitRoof(frame, evidence(photos)), [photos, frame])
  const roof = { ...fit.roof, ...manual }
  const heights = frame.height + roof.rise
  const flagged = entries
    .filter(([, p]) => !p.saved && (p.uncertain || (p.confidence < 0.45 && !p.edited)))
    .map(([s]) => sideTitle(s))
  const valid = !!frame.height && !!count && (!flagged.length || approved)
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  async function progress(text) {
    if (!active.current) throw Error('Closed')
    working(text)
    await new Promise((resolve) => setTimeout(resolve, 12))
    if (!active.current) throw Error('Closed')
  }
  async function run(action) {
    if (busy) return
    try {
      setError('')
      working('Preparing photos…')
      await action()
    } catch (e) {
      if (active.current) setError(e.message || 'Unable to process these photos.')
    } finally {
      if (active.current) working('')
    }
  }
  function edited(next, s) {
    setPhotos(next)
    setError('')
    approve(false)
    if (s) select(s)
  }
  function change(part) {
    setRoof({ ...manual, ...part })
  }
  function reset() {
    const saved = reopen(existing)
    selectDemo(null)
    edited(saved, Object.keys(saved)[0] || 'front')
    setRoof(existing?.roof || null)
    bearing(existing?.angle ?? facadeBearing(project.floors))
  }
  function example() {
    run(async () => {
      const sample = alderHouse()
      const data = await samplePhotos(sheet, exteriorFrame(sample.floors), progress)
      selectDemo(sample)
      bearing(0)
      setRoof(null)
      edited(data, 'front')
    })
  }
  function choose(target = 'batch') {
    slot.current = target
    input.current.multiple = target === 'batch'
    input.current.click()
  }
  function load(files, target) {
    if (!files.length || !frame.height) return
    run(async () => {
      if (target === 'roof') {
        change({ src: await roofDetail(files[0]) })
        return
      }
      const incoming = await loadElevations(
        files,
        source.floors,
        angle,
        frame,
        target === 'batch' ? empty : [target],
        progress,
      )
      edited({ ...photos, ...incoming }, Object.keys(incoming)[0])
      setRoof(manual?.src ? { src: manual.src } : null)
    })
  }
  function relocate(to) {
    if (to === side || !current) return
    const next = { ...photos, [to]: { ...current, uncertain: false } }
    if (photos[to]) next[side] = { ...photos[to], uncertain: false }
    else delete next[side]
    edited(next, to)
  }
  function remove() {
    const next = { ...photos }
    delete next[side]
    edited(next, Object.keys(next)[0] || 'front')
    if (!Object.keys(next).length) setRoof(null)
  }
  function commit() {
    if (!valid) return
    run(async () => {
      const ext = await bakeExterior(photos, frame, angle, roof, progress)
      if (active.current) apply(ext, demo)
    })
  }
  return (
    <div className="sf-ext" aria-busy={!!busy}>
      <input
        ref={input}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
        onChange={(e) => {
          const files = [...e.target.files]
          e.target.value = ''
          load(files, slot.current)
        }}
      />
      <fieldset disabled={!!busy}>
        {!count || !frame.height ? (
          <div className="sf-ext-start">
            <div
              className="sf-ext-upload"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                load([...e.dataTransfer.files], 'batch')
              }}
            >
              <div className="sf-ext-icon">
                <Images size={25} />
              </div>
              <h3>{frame.height ? 'Fit photos to your plans' : 'Start with the interior'}</h3>
              {frame.height ? (
                <>
                  <p>
                    Choose up to four straight-on views, one per side. Include the ground, both corners
                    and the whole roof.
                  </p>
                  <button className="sf-primary" onClick={() => choose()}>
                    <Upload size={16} />
                    Choose photos
                  </button>
                  <small>Or drop files here · 32 MB per image</small>
                  <button className="sf-link" onClick={multiView}>
                    Multiple angles? Use photogrammetry
                  </button>
                </>
              ) : (
                <>
                  <p>
                    Scan or draw rooms first. Their walls and heights set the scale of the exterior.
                  </p>
                  <button className="sf-primary" onClick={scan}>
                    <Scan size={16} />
                    {captureLabel}
                  </button>
                </>
              )}
            </div>
            <div className="sf-ext-example">
              <img src={sheet} alt="Four generated views of a red brick home with a slate roof" />
              <div>
                <h3>Alder House</h3>
                <p>Try four generated views and a two-storey example in a separate project.</p>
                <button className="sf-link" onClick={example}>
                  Try Alder House <ArrowRight size={15} />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="sf-ext-grid">
              <div className="sf-ext-left">
                <div className="sf-ext-tabs" role="group" aria-label="Building elevations">
                  {sides.map((s) => (
                    <button
                      key={s}
                      onClick={() => (photos[s] ? select(s) : choose(s))}
                      aria-pressed={side === s}
                      aria-label={(photos[s] ? 'View ' : 'Add ') + s + ' elevation'}
                    >
                      {photos[s] ? <img src={photos[s].src} alt="" /> : <ImagePlus size={18} />}
                      <span>{sideTitle(s)}</span>
                    </button>
                  ))}
                </div>
                {current.saved ? (
                  <div className="sf-ext-saved">
                    <img src={current.src} alt={'Fitted ' + side + ' wall'} />
                    <p>
                      This project contains the fitted surface. Replace the photo to adjust the original
                      corners.
                    </p>
                  </div>
                ) : (
                  <ElevationEditor
                    key={side}
                    photo={current}
                    onChange={(data) => edited({ ...photos, [side]: { ...current, ...data } })}
                  />
                )}
                <div className="sf-ext-tools">
                  <label>
                    Side
                    <select
                      value={side}
                      aria-label="Assign side"
                      onChange={(e) => relocate(e.target.value)}
                    >
                      {sides.map((s) => (
                        <option key={s} value={s}>
                          {sideTitle(s)}
                          {s !== side && photos[s] ? ' · swap' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="sf-link" onClick={() => choose(side)}>
                    Replace
                  </button>
                  <button aria-label="Remove elevation" title="Remove elevation" onClick={remove}>
                    <Trash2 size={16} />
                  </button>
                </div>
                {flagged.length > 0 && (
                  <label className="sf-ext-confirm">
                    <input
                      type="checkbox"
                      checked={approved}
                      onChange={(e) => approve(e.target.checked)}
                    />
                    I checked the suggested sides and outlines for {flagged.join(', ')}.
                  </label>
                )}
              </div>
              <div className="sf-ext-settings sf-form">
                <div className="sf-ext-summary">
                  <Footprint
                    floor={source.floors.find((f) => f.rooms.length)}
                    {...{ frame, side, angle }}
                  />
                  <div>
                    <strong>{source.name}</strong>
                    <p>
                      {sideTitle(side)} wall · {lengthText(axisWidth(frame, side), units)}
                    </p>
                    <p>Eaves · {lengthText(frame.height, units)}</p>
                  </div>
                </div>
                <details className="sf-ext-bearing">
                  <summary>
                    <RotateCw size={14} /> Front orientation · {+angle.toFixed(1)}°
                    <ChevronDown size={14} />
                  </summary>
                  <div>
                    <Field
                      label="Plan angle"
                      unit="deg"
                      value={+angle.toFixed(3)}
                      min={-180}
                      max={180}
                      onChange={(a) => bearing(normalizeAngle(a))}
                    />
                    <button
                      className="sf-secondary"
                      onClick={() => bearing(normalizeAngle(angle + 90))}
                    >
                      Rotate 90°
                    </button>
                  </div>
                </details>
                <RoofFields
                  {...{ roof, change, units }}
                  auto={() => setRoof(roof.src ? { src: roof.src } : null)}
                  upload={() => choose('roof')}
                />
                <p className="sf-ext-note">
                  {manual && Object.keys(manual).some((k) => k !== 'src')
                    ? 'Using your roof settings.'
                    : fit.warning[0] ||
                      'Roof estimated from the photo outlines. Verify the rise on site.'}
                </p>
                <div className="sf-ext-total">
                  <span>Overall height</span>
                  <strong>{lengthText(heights, units)}</strong>
                </div>
              </div>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          {demo ? (
            <button className="sf-link" onClick={reset}>
              <ArrowLeft size={15} />
              My project
            </button>
          ) : existing ? (
            <button className="sf-link danger" onClick={() => apply(undefined, null)}>
              Remove exterior
            </button>
          ) : (
            <span>{count ? count + ' of 4 elevations' : 'Photos are processed on this device.'}</span>
          )}
          {!!count && !!frame.height && (
            <>
              <button className="sf-secondary" onClick={close}>
                Cancel
              </button>
              <button className="sf-primary" disabled={!valid} onClick={commit}>
                <Box size={16} />
                {demo ? 'Build example' : 'Build exterior'}
              </button>
            </>
          )}
        </footer>
      </fieldset>
      {busy && (
        <div className="sf-ext-busy" role="status">
          {busy}
        </div>
      )}
    </div>
  )
}

export default function Exterior(props) {
  return (
    <Modal title="Exterior photos" close={props.close}>
      <Survey {...props} />
    </Modal>
  )
}
