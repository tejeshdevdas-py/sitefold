import { memo, useMemo, useRef } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Sofa } from 'lucide-react'
import { area, areaText, center, inside, lengthText, openingLine } from './geometry.js'
import { types } from './model.js'

export function createReview(detections, scale) {
  const rooms = detections.map(({ name, kind, points, openings }, index) => ({
    name: name?.trim() || 'Room ' + (index + 1),
    kind: Object.hasOwn(types, kind) ? kind : 'other',
    points,
    openings: openings || [],
    include: true,
    omitted: [],
    renamed: false,
  }))
  const compact = window.matchMedia('(max-width: 850px)').matches
  return { rooms, scale, current: compact ? -1 : 0, furnish: false, edited: false }
}

function chosenOpenings(room) {
  return room.openings.filter((_, index) => !room.omitted.includes(index))
}

function roomsToAdd(rooms) {
  return rooms.flatMap((room, index) =>
    room.include
      ? [
          {
            name: room.name.trim() || 'Room ' + (index + 1),
            kind: room.kind,
            points: room.points,
            openings: chosenOpenings(room),
          },
        ]
      : [],
  )
}

function count(n, label) {
  return n + ' ' + label + (n === 1 ? '' : 's')
}

const PreviewRoom = memo(function PreviewRoom({ room, index, active, pixelsPerMetre }) {
  const { points, include } = room
  const label = useMemo(() => center(points), [points])
  const path = useMemo(() => points.map((p) => p.x + ',' + p.y).join(' '), [points])
  const accent = include ? '#087c68' : '#6a787d'
  return (
    <g>
      <polygon
        points={path}
        fill={include ? types[room.kind][1] : '#f1f3f4'}
        fillOpacity={include ? 0.73 : 0.25}
        stroke={accent}
        vectorEffect="non-scaling-stroke"
        strokeWidth={active ? 3 : 1.6}
        strokeDasharray={include ? undefined : '5 4'}
      />
      <g transform={'translate(' + label.x + ' ' + label.y + ') scale(' + 1 / pixelsPerMetre + ')'}>
        {active && <circle r={18} fill="white" stroke={accent} strokeWidth={1.5} />}
        <circle r={13} fill={include ? accent : 'white'} stroke={accent} />
        <text
          textAnchor="middle"
          y={4.5}
          fontSize={13}
          fontWeight={650}
          fill={include ? 'white' : accent}
        >
          {index + 1}
        </text>
      </g>
    </g>
  )
})

const colors = { door: '#b76519', window: '#2374b1', passage: '#774fa4' }
// Draw all enabled openings last, including on shared edges. A neighboring
// room's opaque wall must not cover an opening owned by the first room.
function PreviewOpenings({ room }) {
  return chosenOpenings(room).map((opening, index) => {
    const [a, b] = openingLine(room, opening)
    const line = {
      x1: a.x,
      y1: a.y,
      x2: b.x,
      y2: b.y,
      vectorEffect: 'non-scaling-stroke',
      strokeLinecap: 'round',
    }
    return (
      <g key={index}>
        <line {...line} stroke="white" strokeWidth={7} />
        <line {...line} stroke={colors[opening.type]} strokeWidth={4} />
      </g>
    )
  })
}

function OpeningChoices({ room, update, units }) {
  if (!room.openings.length) return <small>No openings detected</small>
  return (
    <details>
      <summary>Review openings ({room.openings.length})</summary>
      {room.openings.map(({ type, width }, i) => {
        return (
          <div key={i} className="sf-detect-opening">
            <input
              type="checkbox"
              aria-label={'Include opening ' + (i + 1)}
              checked={!room.omitted.includes(i)}
              onChange={(event) =>
                update({
                  omitted: event.target.checked
                    ? room.omitted.filter((x) => x !== i)
                    : [...room.omitted, i],
                })
              }
            />
            <i style={{ background: colors[type] }} />
            <select
              value={type}
              aria-label={'Opening ' + (i + 1) + ' type'}
              onChange={(event) =>
                update({
                  openings: room.openings.map((opening, index) =>
                    index === i ? { ...opening, type: event.target.value } : opening,
                  ),
                })
              }
            >
              <option value="door">Door</option>
              <option value="window">Window</option>
              <option value="passage">Passage</option>
            </select>
            <span>{lengthText(width, units)}</span>
          </div>
        )
      })}
    </details>
  )
}

export default function RecognitionReview({ Board, image, units, review, setReview, back, onAdd }) {
  const { rooms, current, scale, furnish } = review
  const rows = useRef([])
  const chosen = useMemo(() => roomsToAdd(rooms), [rooms])
  const total = chosen.reduce((sum, room) => sum + area(room.points), 0)
  const openings = chosen.flatMap((room) => room.openings)
  const doors = openings.filter((o) => o.type === 'door').length
  const windows = openings.filter((o) => o.type === 'window').length
  const passages = openings.length - doors - windows

  function show(index, toggle = false) {
    if (index < 0) return
    setReview((prev) => ({ ...prev, current: toggle && prev.current === index ? -1 : index }))
    requestAnimationFrame(() => rows.current[index]?.scrollIntoView({ block: 'nearest' }))
  }

  function update(index, changes) {
    setReview((prev) => ({
      ...prev,
      edited: true,
      rooms: prev.rooms.map((room, i) => (i === index ? { ...room, ...changes } : room)),
    }))
  }

  const inspectPoint = (point) => show(rooms.findIndex((room) => inside(point, room.points)))
  return (
    <main className="sf-cap-work sf-detect">
      <Board mode="review" image={image} scale={scale} units={units} onInspect={inspectPoint}>
        {({ left, top, ratio }) => {
          const pixelsPerMetre = ratio / scale
          return (
            <g transform={'translate(' + left + ' ' + top + ') scale(' + pixelsPerMetre + ')'}>
              {rooms.map((room, i) => (
                <PreviewRoom
                  key={i}
                  room={room}
                  index={i}
                  active={i === current}
                  pixelsPerMetre={pixelsPerMetre}
                />
              ))}
              {rooms.map((room, i) => room.include && <PreviewOpenings key={i} room={room} />)}
            </g>
          )
        }}
      </Board>
      <div className="sf-cap-side">
        <div className="sf-detect-summary" aria-live="polite">
          <div>
            <strong>
              {chosen.length} of {count(rooms.length, 'room')}
            </strong>
            <strong>{areaText(total, units)}</strong>
          </div>
          <div>
            <span>
              <i />
              {count(doors, 'door')}
            </span>
            <span>
              <i />
              {count(windows, 'window')}
            </span>
            {passages > 0 && (
              <span>
                <i style={{ background: colors.passage }} />
                {count(passages, 'passage')}
              </span>
            )}
          </div>
        </div>
        <div className="sf-cap-fields">
          <p>Tap a room to check its suggested type, name and openings.</p>
          <ul aria-label="Detected rooms">
            {rooms.map((room, i) => {
              const active = i === current
              const label = room.name.trim() || 'Room ' + (i + 1)
              const change = (patch) => update(i, patch)
              return (
                <li
                  key={i}
                  ref={(node) => {
                    rows.current[i] = node
                  }}
                  data-active={active}
                >
                  <div className="sf-detect-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={room.include}
                        aria-label={'Include room ' + (i + 1)}
                        onChange={(event) => change({ include: event.target.checked })}
                      />
                    </label>
                    <button
                      type="button"
                      aria-expanded={active && room.include}
                      onClick={() => {
                        if (!room.include) change({ include: true })
                        show(i, room.include)
                      }}
                    >
                      <span>
                        {i + 1}. {label}
                        <small>
                          {areaText(area(room.points), units)} ·{' '}
                          {count(chosenOpenings(room).length, 'opening')}
                        </small>
                      </span>
                      <ChevronDown aria-hidden="true" />
                    </button>
                  </div>
                  {active && room.include && (
                    <div className="sf-detect-detail">
                      <div>
                        <label>
                          Room name
                          <input
                            type="text"
                            value={room.name}
                            placeholder={'Room ' + (i + 1)}
                            maxLength={60}
                            onChange={(event) => change({ name: event.target.value, renamed: true })}
                          />
                        </label>
                        <label>
                          Room type
                          <select
                            value={room.kind}
                            onChange={(event) => {
                              const kind = event.target.value
                              const name = room.renamed && room.name.trim() ? room.name : types[kind][0]
                              change({ kind, name })
                            }}
                          >
                            {Object.entries(types).map(([kind, [name]]) => (
                              <option key={kind} value={kind}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <OpeningChoices room={room} units={units} update={change} />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
        <label className="sf-detect-furnish">
          <Sofa size={18} /> Add starter furniture
          <input
            type="checkbox"
            checked={furnish}
            onChange={(event) => setReview({ ...review, furnish: event.target.checked, edited: true })}
          />
        </label>
        <div className="sf-cap-footer">
          <button
            type="button"
            className="sf-cap-primary"
            disabled={!chosen.length}
            onClick={() => onAdd(chosen, furnish)}
          >
            Add floor <ArrowRight />
          </button>
          <button type="button" onClick={back}>
            <ArrowLeft /> Scale
          </button>
        </div>
      </div>
    </main>
  )
}
