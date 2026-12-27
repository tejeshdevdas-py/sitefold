import { useId, useLayoutEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { clamp, dist, mix } from './geometry.js'
import { validElevation } from './photoSurvey.js'
import './elevationEditor.css'

const wallLabels = ['Left eave', 'Right eave', 'Right base', 'Left base']
const roofLabels = { flat: [], gable: ['Gable peak point'], ridge: ['Left ridge', 'Right ridge'] }
const roofs = [
  ['flat', 'Flat roof', 'M2 14V6H20V14'],
  ['gable', 'Gable peak', 'M2 14V9L11 3L20 9V14'],
  ['ridge', 'Ridge', 'M2 14V9L7 4H15L20 9V14'],
]

function roofType({ quad, ridge }) {
  if (ridge.every((p, i) => dist(p, quad[i]) < 1e-7)) return 'flat'
  return dist(...ridge) < 1e-7 ? 'gable' : 'ridge'
}

function reshape({ quad, ridge }, mode) {
  const [a, b, c, d] = quad
  if (mode === 'flat') return [a, b]
  const eaves = mix(a, b, 0.5)
  const mid = mix(...ridge, 0.5)
  const rise = Math.max(eaves.y - mid.y, 0.24 * (mix(c, d, 0.5).y - eaves.y))
  const lift = ({ x, y }) => ({ x, y: Math.max(0, y - rise) })
  if (mode === 'gable') return [lift(eaves), lift(eaves)]
  return [lift(mix(a, b, 0.22)), lift(mix(a, b, 0.78))]
}

// Keep grabbed points on the same roof type, even when two handles meet.
// Search up to the nearest valid edge so a fast drag cannot invert the wall.
function moveHandle(source, index, dx, dy) {
  const mode = roofType(source)
  const original = index < 4 ? source.quad[index] : source.ridge[index - 4]
  const end = { x: clamp(original.x + dx, 0, 1), y: clamp(original.y + dy, 0, 1) }
  function candidate(t) {
    let { quad, ridge } = source
    const p = mix(original, end, t)
    if (index < 4) {
      quad = quad.map((q, i) => (i === index ? p : q))
      if (mode === 'flat') ridge = quad.slice(0, 2)
    } else {
      ridge = ridge.map((q, i) => (mode === 'gable' || i + 4 === index ? p : q))
    }
    const result = { quad, ridge, edited: true }
    if (mode === 'ridge' && ridge[0].x >= ridge[1].x) return null
    return mode === roofType(result) && validElevation(result) ? result : null
  }
  let best = candidate(1)
  if (best) return best
  let low = 0,
    high = 1
  for (let k = 0; k < 13; k++) {
    const t = (low + high) / 2
    const next = candidate(t)
    if (next) {
      best = next
      low = t
    } else high = t
  }
  return best
}

// Short leader lines keep a ridge endpoint selectable next to an eave.
function targets(points, w, h) {
  const out = []
  for (const point of points) {
    const x = point.x * w,
      y = point.y * h
    const step = 28
    const offset = [
      [0, 0],
      [0, -1],
      [1, 0],
      [-1, 0],
      [0, 1],
      [1, -1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ]
      .map(([u, v]) => ({ x: x + step * u, y: y + step * v }))
      .find((q) => q.x >= 0 && q.x <= w && q.y >= 0 && q.y <= h && out.every((p) => dist(p, q) >= 25))
    out.push(offset || { x, y })
  }
  return out
}

function Loupe({ photo, point, w, h }) {
  const zoom = clamp(photo.width / w, 3.5, 6)
  return (
    <div className="sf-elev-loupe" data-side={point.x < 0.5 ? 'right' : 'left'} aria-hidden="true">
      <img
        src={photo.src}
        alt=""
        draggable={false}
        style={{
          width: w * zoom,
          height: h * zoom,
          transform: 'translate(' + -100 * point.x + '%, ' + -100 * point.y + '%)',
        }}
      />
      <svg viewBox="0 0 100 100">
        <path d="M50 24V46M50 54V76M24 50H46M54 50H76" stroke="#132522" strokeWidth="3" />
        <path d="M50 24V46M50 54V76M24 50H46M54 50H76" stroke="white" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="1.1" fill="#eaff84" />
      </svg>
    </div>
  )
}

export default function ElevationEditor({ photo, onChange }) {
  const { quad, ridge, width, height, src, original } = photo
  const stage = useRef(null)
  const drag = useRef(null)
  const [size, setSize] = useState({ w: 1, h: 1 })
  const [active, activate] = useState(-1)
  const help = useId()
  useLayoutEffect(() => {
    const resize = () => {
      const { clientWidth, clientHeight } = stage.current
      const scale = Math.max(0, Math.min((clientWidth - 24) / width, (clientHeight - 24) / height))
      setSize({ w: width * scale, h: height * scale })
    }
    resize()
    const watcher = new ResizeObserver(resize)
    watcher.observe(stage.current)
    return () => watcher.disconnect()
  }, [width, height])
  const { w, h } = size
  const mode = roofType(photo)
  const labels = [...wallLabels, ...roofLabels[mode]]
  const points = [...quad, ...ridge].slice(0, labels.length)
  const positions = targets(points, w, h)
  const focused = points[active]
  const wall = quad.map((p) => [p.x * w, p.y * h]).join(' ')
  const top = [quad[0], ...ridge, quad[1]]
  const roof = top.map((p) => [p.x * w, p.y * h]).join(' ')

  function begin(e, index) {
    if (drag.current || e.button !== 0 || !e.isPrimary) return
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, index, photo }
    activate(index)
  }
  function update(e) {
    const start = drag.current
    if (!start || start.id !== e.pointerId || !w || !h) return
    const next = moveHandle(
      start.photo,
      start.index,
      (e.clientX - start.x) / w,
      (e.clientY - start.y) / h,
    )
    if (next) onChange(next)
  }
  function finish(e, cancel = false) {
    const start = drag.current
    if (!start || e.pointerId !== start.id) return
    drag.current = null
    activate(-1)
    if (cancel) {
      const { quad, ridge, edited } = start.photo
      onChange({ quad, ridge, edited: !!edited })
    }
  }
  function nudge(e, i) {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ]
    if (!direction || e.altKey || e.ctrlKey || e.metaKey || drag.current) return
    e.preventDefault()
    e.stopPropagation()
    activate(i)
    const amount = e.shiftKey ? 10 : 1
    const next = moveHandle(photo, i, (direction[0] * amount) / width, (direction[1] * amount) / height)
    if (next) onChange(next)
  }

  return (
    <div className="sf-elev" role="group" aria-label="Elevation photo">
      <div className="sf-elev-stage" ref={stage}>
        <div className="sf-elev-image" style={{ width: w, height: h }}>
          <img
            src={src}
            alt="Exterior photograph with adjustable wall and roof outline"
            draggable={false}
          />
          <svg width={w} height={h} aria-hidden="true">
            <path
              d={
                'M0 0H' +
                w +
                'V' +
                h +
                'H0Z M' +
                roof +
                ' ' +
                quad
                  .slice(2)
                  .map((p) => [p.x * w, p.y * h])
                  .join(' ') +
                'Z'
              }
              fill="#10272d55"
              fillRule="evenodd"
            />
            <polygon points={wall} fill="#029f9412" stroke="#062e30" strokeWidth="3.8" />
            <polygon points={wall} fill="none" stroke="#75f2dc" strokeWidth="2" />
            {mode !== 'flat' && (
              <>
                <polyline points={roof} fill="#ffb02c26" stroke="#513e20" strokeWidth="3.8" />
                <polyline points={roof} fill="none" stroke="#ffca70" strokeWidth="2" />
              </>
            )}
            {positions.map((p, i) => {
              const x = points[i].x * w,
                y = points[i].y * h
              if (p.x === x && p.y === y) return null
              return (
                <g key={i}>
                  <line x1={x} y1={y} x2={p.x} y2={p.y} stroke="white" strokeWidth="3" />
                  <line x1={x} y1={y} x2={p.x} y2={p.y} stroke="#243832" strokeDasharray="3 2" />
                  <circle cx={x} cy={y} r="2" stroke="white" fill="#243832" />
                </g>
              )
            })}
          </svg>
          {positions.map((p, i) => (
            <button
              type="button"
              className="sf-elev-point"
              key={labels[i]}
              data-roof={i >= 4}
              data-active={active === i}
              style={{ left: p.x, top: p.y }}
              aria-label={labels[i]}
              aria-describedby={help}
              onPointerDown={(e) => begin(e, i)}
              onPointerMove={update}
              onPointerUp={(e) => finish(e)}
              onPointerCancel={(e) => finish(e, true)}
              onLostPointerCapture={(e) => finish(e)}
              onKeyDown={(e) => nudge(e, i)}
              onFocus={(e) => {
                if (e.target.matches(':focus-visible')) activate(i)
              }}
              onBlur={() => {
                if (!drag.current) activate(-1)
              }}
              onClick={(e) => {
                if (!e.detail) activate(i)
              }}
            >
              <i />
            </button>
          ))}
        </div>
        {focused && w > 0 && <Loupe photo={photo} point={focused} w={w} h={h} />}
      </div>
      <div className="sf-elev-bar">
        <div role="group" aria-label="Roof outline">
          {roofs.map(([key, label, shape]) => {
            const changed = { quad, ridge: reshape(photo, key), edited: true }
            const current = mode === key
            return (
              <button
                type="button"
                key={key}
                aria-pressed={current}
                disabled={!current && !validElevation(changed)}
                onClick={() => {
                  if (!current) onChange(changed)
                }}
              >
                <svg width="20" height="16" viewBox="0 0 22 17" fill="none" aria-hidden="true">
                  <path d={shape} stroke="currentColor" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
                {label}
              </button>
            )
          })}
        </div>
        <button
          type="button"
          aria-label="Reset photo points"
          title="Restore detected points"
          disabled={!original || !photo.edited}
          onClick={() => onChange({ quad: original.quad, ridge: original.ridge, edited: false })}
        >
          <RotateCcw size={14} /> Reset
        </button>
      </div>
      <div className="sf-elev-hint">
        <span aria-live="polite" aria-atomic="true">
          {focused && (
            <>
              {labels[active]} · {Math.round(focused.x * width)}, {Math.round(focused.y * height)} px
            </>
          )}
        </span>
        <span id={help} className={focused ? 'sf-elev-hidden' : undefined}>
          Drag wall corners and roof points. <span>Use arrow keys for 1 px, Shift for 10.</span>
        </span>
      </div>
    </div>
  )
}
