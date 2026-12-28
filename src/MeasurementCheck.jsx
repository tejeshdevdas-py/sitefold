import { useId, useMemo, useRef, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { bounds, openingLine, signed } from './geometry.js'
import { download } from './storage.js'
import {
  DEFAULT_TOLERANCE,
  MAX_CHECK_CSV_SIZE,
  checkMeasurements,
  measurementContext,
  measurementCSV,
  readFieldLength,
  readMeasurementCSV,
} from './measurementCheck.js'
import './measurementCheck.css'

const INCH = 0.0254
const STATUS = {
  pending: 'Awaiting reading',
  within: 'Within tolerance',
  above: 'Above tolerance',
  unrated: 'Set tolerance',
}
const planNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 })
const differenceNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const inputText = (metres, scale) => (metres === null ? '' : String(metres / scale))

function WallDiagram({ room, results, active }) {
  const width = 320
  const height = 216
  const box = bounds(room.points)
  const scale = Math.min((width - 72) / box.w, (height - 72) / box.d)
  const x = (n) => (n - box.x - box.w / 2) * scale + width / 2
  const y = (n) => (n - box.y - box.d / 2) * scale + height / 2
  const points = room.points.map((p) => [x(p.x), y(p.y)].join(',')).join(' ')
  const outward = signed(room.points) >= 0 ? 1 : -1

  return (
    <figure className="sf-check-diagram">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Room outline with numbered wall segments"
      >
        <polygon points={points} className="sf-check-fill" />
        {results.map(({ a, b, number, status }) => (
          <line
            key={number}
            className="sf-check-wall"
            data-state={status}
            data-active={active === number}
            x1={x(a.x)}
            y1={y(a.y)}
            x2={x(b.x)}
            y2={y(b.y)}
          />
        ))}
        {(room.openings || []).map((opening) => {
          if (!Number.isInteger(opening.edge) || !room.points[opening.edge]) return null
          const [a, b] = openingLine(room, opening)
          return (
            <line
              key={opening.id}
              className="sf-check-opening"
              x1={x(a.x)}
              y1={y(a.y)}
              x2={x(b.x)}
              y2={y(b.y)}
            />
          )
        })}
        {results.map(({ a, b, number, plan, status }) => {
          const cx = x((a.x + b.x) / 2) + (outward * 16 * (b.y - a.y)) / plan
          const cy = y((a.y + b.y) / 2) - (outward * 16 * (b.x - a.x)) / plan
          return (
            <g
              key={number}
              transform={`translate(${cx} ${cy})`}
              data-state={status}
              data-active={active === number}
            >
              <circle r={number < 100 ? 10 : 12} />
              <text dy="0.35em">{number}</text>
            </g>
          )
        })}
      </svg>
      <figcaption className="sf-check-legend">
        {['pending', 'within', 'above'].map((status) => (
          <span key={status} data-state={status}>
            {STATUS[status]}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}

function CheckSession({ context, floor, room, units, close }) {
  const imperial = units === 'ft'
  const fieldUnit = imperial ? 'in' : 'm'
  const fieldScale = imperial ? INCH : 1
  const errorUnit = imperial ? 'in' : 'mm'
  const errorScale = imperial ? INCH : 0.001
  const [values, setValues] = useState(() => context.walls.map(() => ''))
  const [toleranceText, setTolerance] = useState(
    imperial ? '1' : inputText(DEFAULT_TOLERANCE, errorScale),
  )
  const [active, setActive] = useState(null)
  const [notice, setNotice] = useState(null)
  const chooser = useRef()
  const importRequest = useRef(0)
  const toleranceId = useId()
  const tolerance = readFieldLength(toleranceText, errorScale)
  const readings = values.map((value) => readFieldLength(value, fieldScale))
  const invalid = values.some((value, i) => value.trim() && readings[i] === null)
  const { results, measured, within, mean, max } = checkMeasurements(context.walls, readings, tolerance)
  const errorText = (length) => `${differenceNumber.format(length / errorScale)} ${errorUnit}`

  const importCheck = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const request = ++importRequest.current
    try {
      if (file.size > MAX_CHECK_CSV_SIZE) throw new Error('This measurement CSV is too large.')
      const imported = readMeasurementCSV(context, await file.text())
      if (request !== importRequest.current) return
      setValues(imported.readings.map((value) => inputText(value, fieldScale)))
      setTolerance(inputText(imported.tolerance, errorScale))
      setNotice({ text: 'Measurement check loaded.' })
    } catch (error) {
      if (request !== importRequest.current) return
      setNotice({ text: error.message || 'Could not load the measurement CSV.', error: true })
    }
  }

  const exportCheck = () => {
    const content = measurementCSV(context, readings, tolerance)
    download(
      new Blob([content], { type: 'text/csv;charset=utf-8' }),
      `${room.name} - Measurement check.csv`,
    )
  }

  return (
    <section className="sf-check">
      <div className="sf-check-intro">
        <h3>{room.name}</h3>
        <span>{floor.name}</span>
      </div>
      <p className="sf-check-guide">
        Measure each numbered wall horizontally from corner to corner with a tape or laser. Use the full
        span across any openings.
      </p>
      <div className="sf-check-workspace">
        <div className="sf-check-overview">
          <WallDiagram room={room} results={results} active={active} />
          <label className="sf-check-tolerance" htmlFor={toleranceId}>
            <span>Allowed difference</span>
            <span className="sf-check-input">
              <input
                id={toleranceId}
                value={toleranceText}
                onChange={(event) => setTolerance(event.target.value)}
                inputMode="decimal"
                maxLength={24}
                aria-invalid={tolerance === null}
                aria-describedby={tolerance === null ? `${toleranceId}-hint` : undefined}
              />
              <span>{errorUnit}</span>
            </span>
          </label>
          {tolerance === null && (
            <p className="sf-check-error" id={`${toleranceId}-hint`}>
              Enter a positive tolerance.
            </p>
          )}
          <dl className="sf-check-stats">
            <div>
              <dt>Measured</dt>
              <dd>
                {measured} / {results.length}
              </dd>
            </div>
            <div>
              <dt>Within tolerance</dt>
              <dd>{measured && tolerance ? `${within} / ${measured}` : '—'}</dd>
            </div>
            <div>
              <dt>Mean error</dt>
              <dd>{mean === null ? '—' : errorText(mean)}</dd>
            </div>
            <div>
              <dt>Largest error</dt>
              <dd>{max === null ? '—' : errorText(max)}</dd>
            </div>
          </dl>
        </div>
        <table className="sf-check-table" aria-label="Wall measurements">
          <thead>
            <tr>
              <th scope="col">Wall</th>
              <th scope="col">Plan</th>
              <th scope="col">Field</th>
              <th scope="col">Absolute error</th>
            </tr>
          </thead>
          <tbody>
            {results.map(({ number, plan, error, status }, index) => {
              const bad = !!values[index].trim() && readings[index] === null
              return (
                <tr key={number} data-state={status} data-active={active === number}>
                  <th scope="row">
                    <span className="sf-check-wall-number">{number}</span>
                  </th>
                  <td>
                    {planNumber.format(plan / fieldScale)} {fieldUnit}
                  </td>
                  <td>
                    <label className="sf-check-input">
                      <input
                        aria-label={`Wall ${number} field measurement in ${fieldUnit === 'm' ? 'metres' : 'inches'}`}
                        aria-invalid={bad}
                        value={values[index]}
                        inputMode="decimal"
                        placeholder="—"
                        maxLength={24}
                        onFocus={() => setActive(number)}
                        onBlur={() => setActive(null)}
                        onChange={(event) => {
                          const value = event.target.value
                          setValues((prev) => prev.map((current, i) => (i === index ? value : current)))
                        }}
                      />
                      <span>{fieldUnit}</span>
                    </label>
                  </td>
                  <td>
                    {error === null ? '—' : errorText(error)}
                    {bad ? (
                      <small className="sf-check-error">Enter a positive length</small>
                    ) : (
                      error !== null && <small>{STATUS[status]}</small>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="sf-check-guide">
        These differences apply to the walls you measured. Export a CSV to keep your readings and load
        it with the same room outline.
      </p>
      <footer className="sf-check-actions">
        <input ref={chooser} type="file" accept=".csv,text/csv" onChange={importCheck} hidden />
        <button type="button" className="sf-secondary" onClick={() => chooser.current.click()}>
          <Upload size={15} aria-hidden="true" /> Load CSV
        </button>
        <button
          type="button"
          className="sf-primary"
          disabled={!measured || !tolerance || invalid}
          onClick={exportCheck}
        >
          <Download size={15} aria-hidden="true" /> Export CSV
        </button>
        {close && (
          <button type="button" className="sf-secondary sf-check-done" onClick={close}>
            Done
          </button>
        )}
      </footer>
      {notice && (
        <p
          className={notice.error ? 'sf-check-error' : 'sf-check-notice'}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.text}
        </p>
      )}
    </section>
  )
}

export default function MeasurementCheck({ project, floor, room, units, close }) {
  const context = useMemo(() => measurementContext(project, floor, room), [project, floor, room])
  if (!context)
    return (
      <p className="sf-check-guide">Select a room with a complete outline to check its wall lengths.</p>
    )
  return (
    <CheckSession key={`${context.identity}:${units}`} {...{ context, floor, room, units, close }} />
  )
}
