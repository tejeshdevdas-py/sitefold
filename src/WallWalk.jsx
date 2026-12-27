import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Plus, Undo2, X } from 'lucide-react'
import { area, areaText, bounds, dist, factor } from './geometry.js'
import { closeWalk, nextWall } from './walk.js'
import './wallWalk.css'

const directions = ['East', 'South', 'West', 'North']
const numeric = (s) => (/^\d*([.,]\d+)?$/.test(s) && s ? Number(s.replace(',', '.')) : NaN)

function Sketch({ path, draft, canClose, label }) {
  const { x, y, w, d } = bounds(path)
  const scale = Math.min(290 / (w || 0.01), 144 / (d || 0.01))
  const points = path.map((p) => ({
    x: 180 + (p.x - x - w / 2) * scale,
    y: 100 + (p.y - y - d / 2) * scale,
  }))
  const a = points[0],
    b = points.at(-1)
  return (
    <svg viewBox="0 0 360 200" role="img" aria-label="Measured outline with dashed closing wall">
      {canClose && (
        <>
          <polygon
            fill="#c6ebe1"
            fillOpacity=".52"
            points={points.map((p) => p.x + ',' + p.y).join(' ')}
          />
          <line
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="#31937f"
            strokeWidth="2"
            strokeDasharray="5 5"
          />
        </>
      )}
      {points.slice(1).map((p, i) => {
        const prev = points[i]
        const color = draft && i === points.length - 2 ? '#0c997f' : '#203537'
        return (
          <g key={i}>
            <line
              x1={prev.x}
              y1={prev.y}
              x2={p.x}
              y2={p.y}
              stroke={color}
              strokeLinecap="round"
              strokeWidth="3.5"
            />
            {dist(p, prev) >= 48 && (
              <text
                x={(p.x + prev.x) / 2}
                y={(p.y + prev.y) / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fill={color}
                stroke="#f6f9f8"
                strokeWidth="6"
                strokeLinejoin="round"
                paintOrder="stroke"
                fontWeight="650"
                fontSize="11"
              >
                {label(dist(path[i], path[i + 1]))}
              </text>
            )}
          </g>
        )
      })}
      <circle cx={a.x} cy={a.y} r="5" stroke="#087c68" fill="white" strokeWidth="2" />
      {points.length === 1 && (
        <text x="180" y="126" textAnchor="middle" fill="#627471" fontSize="12">
          Start at a corner
        </text>
      )}
      {points.length > 1 && (
        <circle cx={b.x} cy={b.y} r="6" fill="#087c68" stroke="white" strokeWidth="2" />
      )}
    </svg>
  )
}

export default function WallWalk({ units, onDone, onClose }) {
  const dialog = useRef(null),
    input = useRef(null)
  const [steps, setSteps] = useState([])
  const [distance, setDistance] = useState('')
  const [heading, setHeading] = useState('0')
  const angle = numeric(heading)
  const path = [{ x: 0, y: 0 }, ...steps.map((step) => step.end)]
  const draft = distance ? nextWall(path, numeric(distance) / factor(units), angle) : null
  const preview = draft?.path ?? path
  const result = closeWalk(preview)
  const ready = !!result.points && !draft?.error
  const label = (n) => +(n * factor(units)).toFixed(3) + ' ' + units
  const finish = () => {
    if (ready) onDone(result.points)
  }
  useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    input.current.focus()
    return () => node.close()
  }, [])
  function add(e) {
    e.preventDefault()
    if (!draft?.path) return
    if (draft.closed) return finish()
    setSteps([...steps, { end: draft.path.at(-1), distance, heading }])
    setHeading(String(+((angle + 90) % 360).toFixed(8)))
    setDistance('')
    input.current.focus()
  }
  function back() {
    const previous = steps.at(-1)
    if (!previous) return
    setDistance(previous.distance)
    setHeading(previous.heading)
    setSteps(steps.slice(0, -1))
    input.current.focus()
    input.current.select()
  }
  return (
    <dialog
      ref={dialog}
      className="sf-walk"
      aria-label="Measure walls"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form onSubmit={add}>
        <div className="sf-walk-row">
          <h2>Measure walls</h2>
          <button className="sf-icon" aria-label="Close" type="button" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <p>Enter each wall in order. The dashed line joins the last corner to the start.</p>
        <div className="sf-wall-preview">
          <Sketch
            path={preview}
            draft={!!draft?.path && !draft.closed}
            canClose={ready}
            label={label}
          />
          <div className="sf-walk-row">
            <span>{steps.length} added</span>
            {ready && (
              <>
                <span>Closing wall {label(dist(preview[0], preview.at(-1)))}</span>
                <b>{areaText(area(result.points), units)}</b>
              </>
            )}
          </div>
        </div>
        <div className="sf-walk-row">
          <strong>Wall {steps.length + 1}</strong>
          <button className="sf-link" type="button" disabled={!steps.length} onClick={back}>
            <Undo2 size={15} />
            Back one wall
          </button>
        </div>
        <div className="sf-walk-directions">
          {directions.map((name, index) => (
            <button
              key={name}
              type="button"
              aria-pressed={angle % 360 === index * 90}
              onClick={() => {
                setHeading(String(index * 90))
                input.current.focus()
              }}
            >
              <ArrowRight size={17} style={{ transform: 'rotate(' + index * 90 + 'deg)' }} />
              {name}
            </button>
          ))}
        </div>
        <div className="sf-walk-fields">
          <label>
            Length ({units})
            <input
              ref={input}
              inputMode="decimal"
              enterKeyHint="next"
              maxLength={14}
              placeholder="0.00"
              autoComplete="off"
              value={distance}
              onChange={(e) => setDistance(e.target.value)}
            />
          </label>
          <label>
            Angle (°)
            <input
              inputMode="decimal"
              maxLength={12}
              value={heading}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setHeading(e.target.value)}
            />
          </label>
          <button className="sf-primary" disabled={!draft?.path}>
            {draft?.closed ? (
              <>
                <Check size={16} />
                Finish
              </>
            ) : (
              <>
                <Plus size={16} />
                Add wall
              </>
            )}
          </button>
        </div>
        <p role="status" className={draft?.error ? 'danger' : ''}>
          {draft?.error ||
            (ready
              ? draft?.closed
                ? 'Back at the starting corner. Finish to use this outline.'
                : draft
                  ? 'Closing includes the current length and the dashed wall.'
                  : 'Add another wall or finish with the dashed wall.'
              : preview.length > 2
                ? result.error
                : 'Angles run clockwise from east. South is 90°.')}
        </p>
        <div className="sf-walk-row sf-walk-bottom">
          <button type="button" className="sf-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="sf-primary" disabled={!ready} onClick={finish}>
            <Check size={16} />
            Close room
          </button>
        </div>
      </form>
    </dialog>
  )
}
