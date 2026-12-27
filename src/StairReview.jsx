import { useMemo, useState } from 'react'
import {
  ArrowUpRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Box,
  Plus,
  TriangleAlert,
  Layers,
  CheckCircle2,
} from 'lucide-react'
import { Modal } from './ui.jsx'
import { lengthText } from './geometry.js'
import { alignStoreys } from './stairAlignment.js'
import { buildingModel } from './building.js'
import { stairExample } from './stairExample.js'
import StairPreview from './StairPreview.jsx'
import './stairReview.css'

const number = (i) => String(i + 1).padStart(2, '0')
const turn = (n) => Number(n.toFixed(1)) + '°'
function description(option, floors, i) {
  function name(index, id) {
    const floor = floors[index]
    const markers = floor.rooms.flatMap((r) =>
      r.items.filter((a) => a.type === 'stairs').map((a) => ({ a, r })),
    )
    const n = markers.findIndex((entry) => entry.a.id === id)
    const room = markers[n]?.r
    return (room?.name || floor.name) + (markers.length > 1 ? ' #' + (n + 1) : '')
  }
  return name(i, option.lowerItemId) + ' → ' + name(i + 1, option.upperItemId)
}

function Alignment({ source, demo, units, apply, place, draw, addFloor, changeDemo, close }) {
  const [choices, choose] = useState({})
  const [overlay, setOverlay] = useState(false)
  const [error, setError] = useState('')
  const result = useMemo(() => alignStoreys(source.floors, choices), [source, choices])
  const { floors, steps } = result
  const flights = useMemo(() => buildingModel(floors).levels, [floors])
  const status = steps.map((s, i) => {
    if (!s.selected) return s.reason
    const count = flights.find((l) => l.index === i)?.stairs.length || 0
    if (count < s.selected.pairs.length)
      return 'A flight crosses a wall or another stairwell. Move or resize its markers inside both rooms.'
    return ''
  })
  const pending = (i) => !!status[i] || (steps[i].ambiguous && !steps[i].confirmed)
  const [index, focus] = useState(() =>
    Math.max(
      0,
      steps.findIndex((_, i) => pending(i)),
    ),
  )
  const step = steps[index],
    selected = step?.selected
  const [lower, upper] = floors.slice(index, index + 2)
  const ready = result.ready && !status.some(Boolean)
  const original = source.floors
  const options = step?.options || []
  const current = selected ? options.indexOf(selected) : 0
  const rooms = floors.reduce((n, f) => n + f.rooms.length, 0)
  const count = flights.reduce((n, l) => n + l.stairs.length, 0)
  const next = steps.findIndex((_, i) => i !== index && pending(i))
  function pick(value) {
    setError('')
    choose({ ...choices, [upper.id]: value.key })
  }
  function build() {
    if (!ready) return
    try {
      apply(floors, demo ? source : null)
    } catch {
      setError(
        'A floor failed the project checks. Check wall openings and room outlines before trying again.',
      )
    }
  }
  const action = (floor) =>
    floor.rooms.length ? (
      <button className="sf-link" onClick={() => place(floor.id)}>
        <Plus size={14} /> Place stairs
      </button>
    ) : (
      <button className="sf-link" onClick={() => draw(floor.id)}>
        <Plus size={14} /> Add room
      </button>
    )
  const needsChoice = step?.ambiguous && !step.confirmed
  return (
    <div className="sf-stair-review">
      <section className="sf-stair-visual">
        <div className="sf-stair-strip">
          <b>{demo ? 'Juniper House · Example' : source.name}</b>
          {step && (
            <div role="group" aria-label="Alignment preview">
              <button aria-pressed={!overlay} onClick={() => setOverlay(false)}>
                Stack
              </button>
              <button aria-pressed={overlay} onClick={() => setOverlay(true)}>
                Overlay
              </button>
            </div>
          )}
        </div>
        <div className="sf-stair-picture">
          <StairPreview {...{ floors, steps, index, overlay }} />
        </div>
        <div className="sf-stair-caption">
          {overlay ? (
            <>
              <span className="lower">{lower.name}</span>
              <span className="higher">{upper.name}</span>
            </>
          ) : (
            <>
              <span>
                {floors.length} {floors.length === 1 ? 'floor' : 'floors'}
              </span>
              <span>
                {rooms} {rooms === 1 ? 'room' : 'rooms'}
              </span>
              <span className="flight">
                {count} {count === 1 ? 'flight' : 'flights'}
              </span>
            </>
          )}
        </div>
      </section>
      <div className="sf-stair-panel">
        <h3>{step ? 'Floor connections' : 'Connect another floor'}</h3>
        <p>
          {step
            ? 'Match the same flight on both floors. ' + floors[0].name + ' stays fixed.'
            : 'Add a floor above this one, then mark the same staircase on both plans.'}
        </p>
        {!!steps.length && (
          <div className="sf-stair-links" role="group" aria-label="Floor connections">
            {steps.map((s, i) => (
              <button key={s.upperId} aria-pressed={index === i} onClick={() => focus(i)}>
                <b>
                  {number(i)} <ArrowUpRight size={14} /> {number(i + 1)}
                </b>
                <span>{floors[i + 1].name}</span>
                {pending(i) ? (
                  <em>
                    <TriangleAlert size={14} />
                    {status[i] ? 'Check' : 'Review'}
                  </em>
                ) : (
                  <CheckCircle2 size={17} />
                )}
              </button>
            ))}
          </div>
        )}
        {step && (
          <div className="sf-flight-title">
            <span>{lower.name}</span>
            <ArrowUp size={14} />
            <span>{upper.name}</span>
          </div>
        )}
        {!!options.length && (
          <>
            {options.length > 1 && (
              <div className="sf-placement">
                <button
                  aria-label="Previous placement"
                  title="Previous placement"
                  onClick={() => pick(options[(current + options.length - 1) % options.length])}
                >
                  <ChevronLeft size={17} />
                </button>
                <select
                  aria-label="Stair placement"
                  value={options[current].key}
                  onChange={(e) => pick(options[e.target.selectedIndex])}
                >
                  {options.map((o, i) => (
                    <option key={o.key} value={o.key}>
                      {i + 1} of {options.length} · {turn(o.turn)} {o.reversed ? '· Reversed' : ''}
                    </option>
                  ))}
                </select>
                <button
                  aria-label="Next placement"
                  title="Next placement"
                  onClick={() => pick(options[(current + 1) % options.length])}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            )}
            {selected && (
              <>
                <div className="sf-stair-pair" title={description(selected, original, index)}>
                  {description(selected, original, index)}
                </div>
                <div className="sf-delta">
                  <span>
                    Rotation<b>{turn(selected.turn)}</b>
                  </span>
                  <span>
                    Shift X<b>{lengthText(selected.dx, units)}</b>
                  </span>
                  <span>
                    Shift Y<b>{lengthText(selected.dy, units)}</b>
                  </span>
                </div>
              </>
            )}
          </>
        )}
        {(status[index] || needsChoice || selected?.conflicts || selected?.uncertain) && (
          <div className="sf-stair-warn" role="status">
            {status[index] ||
              (needsChoice
                ? step.reason
                : selected.conflicts
                  ? 'The two arrows face opposite ways. Check the flight direction.'
                  : 'Scanned stair directions are estimates. Check which end is higher.')}
            {needsChoice && selected && !status[index] && (
              <button className="sf-link" onClick={() => pick(selected)}>
                <Check size={15} />
                Confirm this placement
              </button>
            )}
          </div>
        )}
        {(!step || status[index]) && !demo ? (
          <div className="sf-stair-place">
            <p>Point both arrows uphill. Keep the full run inside the room.</p>
            {[lower, upper].filter(Boolean).map((f) => (
              <div key={f.id}>
                <strong>{f.name}</strong>
                {action(f)}
              </div>
            ))}
            {!step && (
              <button className="sf-secondary" onClick={addFloor}>
                <Plus size={15} />
                New floor
              </button>
            )}
          </div>
        ) : (
          selected &&
          !status[index] &&
          !needsChoice && (
            <p className="sf-stair-match">
              <CheckCircle2 size={16} />{' '}
              {selected.pairs.length === 1
                ? 'One flight matched'
                : selected.pairs.length + ' flights matched'}{' '}
              · {lengthText(selected.residual, units)} centre offset
            </p>
          )
        )}
        {!ready && next !== -1 && !pending(index) && (
          <button className="sf-link" onClick={() => focus(next)}>
            Review next connection <ChevronRight size={15} />
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {demo && (
          <p className="sf-demo-hint">
            Creates a separate example project. Your current plans stay on this device.
          </p>
        )}
      </div>
      <footer>
        <button className="sf-link" onClick={changeDemo}>
          {demo ? (
            <>
              <ChevronLeft size={15} />
              My project
            </>
          ) : (
            <>
              <Layers size={15} />
              Try three floors
            </>
          )}
        </button>
        <button className="sf-secondary" onClick={close}>
          Cancel
        </button>
        <button className="sf-primary" disabled={!ready} onClick={build}>
          <Box size={16} />
          Align and build
        </button>
      </footer>
    </div>
  )
}

export default function StairReview({ project, ...props }) {
  const [demo, show] = useState(null)
  return (
    <Modal title="Align by stairs" close={props.close}>
      <Alignment
        {...props}
        key={demo?.id || project.id}
        demo={!!demo}
        source={demo || project}
        changeDemo={() => show(demo ? null : stairExample())}
      />
    </Modal>
  )
}
