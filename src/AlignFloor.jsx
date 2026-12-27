import { useState } from 'react'
import { Move } from 'lucide-react'
import { bounds, factor } from './geometry.js'
import { shiftFloor } from './renovation.js'
import { Modal } from './ui.jsx'

const vertices = (f) => f.rooms.flatMap((r) => r.points)
const anchor = (b, a) => [b.x + (b.w * (a % 3)) / 2, b.y + (b.d * Math.floor(a / 3)) / 2]
const positions = [
  'Top left',
  'Top centre',
  'Top right',
  'Middle left',
  'Centre',
  'Middle right',
  'Bottom left',
  'Bottom centre',
  'Bottom right',
]

export default function AlignFloor({ project, floor, units, apply, close, stairs }) {
  const others = project.floors.filter((f) => f.id !== floor.id && f.rooms.length)
  const [ref, setRef] = useState(others.at(-1)?.id)
  const target = others.find((f) => f.id === ref)
  const [choice, choose] = useState(-1)
  const [delta, setDelta] = useState(['0', '0'])
  const multiplier = factor(units)
  const [dx, dy] = delta.map((v) => Number(v) / multiplier)
  const valid = delta.every(
    (v) => v.trim().length && Number.isFinite(Number(v)) && Math.abs(Number(v) / multiplier) <= 200,
  )
  const moving = valid ? shiftFloor(floor, dx, dy) : floor
  const b = bounds([...vertices(target), ...vertices(moving)])
  const margin = 0.08 * Math.max(b.w, b.d)
  function align(index, goal = target) {
    const a = anchor(bounds(vertices(floor)), index)
    const b = anchor(bounds(vertices(goal)), index)
    choose(index)
    setDelta(b.map((v, i) => String(+((v - a[i]) * multiplier).toFixed(6))))
  }
  return (
    <Modal title="Align floors" close={close} wide>
      <form
        className="sf-form sf-align"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) apply(moving)
        }}
      >
        <div className="sf-align-preview">
          <svg
            aria-label="Alignment preview"
            viewBox={[b.x - margin, b.y - margin, b.w + 2 * margin, b.d + 2 * margin].join(' ')}
          >
            {[target, moving].map((level, i) => (
              <g
                key={level.id}
                stroke={i ? '#037b66' : '#7a8998'}
                fill={i ? '#42c9a9' : '#8fa2b8'}
                fillOpacity={i ? 0.18 : 0.1}
              >
                {level.rooms.map((r) => (
                  <polygon
                    key={r.id}
                    points={r.points.map((p) => [p.x, p.y].join(',')).join(' ')}
                    vectorEffect="non-scaling-stroke"
                    strokeWidth={i ? 2 : 1.6}
                    strokeDasharray={i ? 'none' : '6 3'}
                  />
                ))}
              </g>
            ))}
          </svg>
          <div>
            <b>{floor.name}</b>
            <span>{target.name}</span>
          </div>
        </div>
        <div className="sf-align-options">
          <button type="button" className="sf-link" onClick={stairs}>
            Auto-align by stairs
          </button>
          <label>
            Reference floor
            <select
              value={ref}
              onChange={(e) => {
                setRef(e.target.value)
                if (choice >= 0)
                  align(
                    choice,
                    others.find((f) => f.id === e.target.value),
                  )
              }}
            >
              {others.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <div className="sf-anchor-guide">
            <div className="sf-anchor-grid" role="group" aria-label="Alignment point">
              {positions.map((name, i) => (
                <button
                  type="button"
                  key={name}
                  title={name}
                  aria-label={name}
                  aria-pressed={choice === i}
                  onClick={() => align(i)}
                >
                  <i />
                </button>
              ))}
            </div>
            <p>Match a corner, edge midpoint or centre of the two floor outlines.</p>
          </div>
          <div className="sf-pair">
            {['Right', 'Down'].map((name, i) => (
              <label key={name}>
                {name} ({units})
                <input
                  type="number"
                  step="any"
                  required
                  value={delta[i]}
                  onChange={(e) => {
                    choose(-1)
                    setDelta(delta.map((v, j) => (j === i ? e.target.value : v)))
                  }}
                />
              </label>
            ))}
          </div>
          <p className="sf-subtle">
            {valid
              ? 'Use negative values to move left or up. The original drawing and saved comparison move with the floor.'
              : 'Enter a distance of up to 200 m in each direction.'}
          </p>
        </div>
        <footer>
          <button type="button" className="sf-secondary" onClick={close}>
            Cancel
          </button>
          <button className="sf-primary" disabled={!valid || (!dx && !dy)}>
            <Move size={16} />
            Move floor
          </button>
        </footer>
      </form>
    </Modal>
  )
}
