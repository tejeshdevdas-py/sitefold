import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Focus,
  GitCompare,
  History,
  Layers2,
  Maximize,
  Minus,
  Plus,
  RotateCcw,
  Save,
  SquareDashed,
  SquareSplitHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import { Drawing, asString } from './Drawing.jsx'
import { bounds, clamp, dist, factor, inside, lengthText, mix, openingLine } from './geometry.js'
import { furniture, types } from './model.js'
import { Modal, Icon } from './ui.jsx'
import EstimateDelta from './EstimateDelta.jsx'
import { compareBounds, compareLayouts, wallDifference } from './comparison.js'
import './compare.css'

const baselineInk = '#b04622'
const currentInk = '#007b61'
const prefs = { labels: true, dimensions: false, furniture: true, notes: false, underlay: false }
const finishes = { ...prefs, style: 'finishes' }
const modes = [
  ['swipe', 'Swipe', SquareSplitHorizontal],
  ['overlay', 'Changes', Layers2],
  ['side', 'Side by side', Columns2],
]
const metrics = [
  ['area', 'Floor area'],
  ['rooms', 'Rooms'],
  ['door', 'Doors'],
  ['window', 'Windows'],
  ['passage', 'Passages'],
  ['items', 'Furniture'],
]
const areaNumber = (a, units) => (a * factor(units) ** 2).toFixed(1)
const areaLabel = (a, units) => areaNumber(a, units) + ' ' + units + '²'
const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '')
const titleCase = (word) => word[0].toUpperCase() + word.slice(1)
const roomName = (r) => (r.after || r.before).name
const describeDate = (date) =>
  new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
const formatFinish = (finish) => (finish ? titleCase(finish) : 'Unspecified')
const count = (n, label) => n + ' ' + label + (n === 1 ? '' : 's')

function Stats({ report, units }) {
  return (
    <table className="sf-cmp-stats" aria-label="Floor totals">
      <thead>
        <tr>
          <th>Measure</th>
          <th>Before</th>
          <th>Now</th>
          <th>Change</th>
        </tr>
      </thead>
      <tbody>
        {metrics.map(([key, label]) => {
          const a = report.before[key],
            b = report.after[key]
          if (key === 'passage' && !a && !b) return null
          const isArea = key === 'area'
          const render = (value) => (isArea ? areaNumber(value, units) : value)
          const delta = Number(render(b - a))
          return (
            <tr key={key}>
              <th scope="row">
                {label}
                {isArea && <span> ({units}²)</span>}
              </th>
              <td>{render(a)}</td>
              <td>{render(b)}</td>
              <td className={delta > 0 ? 'up' : delta < 0 ? 'down' : ''}>
                {delta ? sign(delta) + render(Math.abs(b - a)) : '—'}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function roomDetail(row, key, units) {
  const b = row.before,
    a = row.after
  const length = (n) => lengthText(n, units)
  switch (key) {
    case 'moved':
      return 'Room moved ' + length(dist(bounds(b.points), bounds(a.points)))
    case 'reshaped':
      return 'Wall layout changed'
    case 'height':
      return 'Ceiling height · ' + length(b.height) + ' → ' + length(a.height)
    case 'name':
      return 'Renamed from “' + b.name + '”'
    case 'kind':
      return types[b.kind][0] + ' → ' + types[a.kind][0]
    case 'finish':
      return 'Floor finish · ' + formatFinish(b.finish) + ' → ' + formatFinish(a.finish)
    case 'color':
      return 'Room color changed'
    case 'label':
      return 'Label repositioned'
    default:
      return 'Room ' + key
  }
}

function featureDetail(row, change, opening, units) {
  const { before: b, after: a, changes } = change
  const name = (value) => (opening ? titleCase(value.type) : furniture[value.type][0])
  const location = (room, object) => (opening ? mix(...openingLine(room, object), 0.5) : object)
  const text = changes.map((key) => {
    switch (key) {
      case 'replaced':
        return name(b) + ' → ' + name(a)
      case 'moved':
        return 'moved ' + lengthText(dist(location(row.before, b), location(row.after, a)), units)
      case 'resized':
        return opening
          ? lengthText(b.width, units) + ' → ' + lengthText(a.width, units)
          : 'resized to ' + lengthText(a.w, units) + ' × ' + lengthText(a.d, units)
      case 'rotated':
        return opening ? 'rotated' : 'rotated to ' + a.angle + '°'
      case 'flipped':
        return 'hinge reversed'
      default:
        return key
    }
  })
  return (changes.includes('replaced') ? '' : name(a || b) + ' ') + text.join(', ')
}

function description(row, units) {
  if (row.status !== 'changed') return areaLabel(row.afterArea || row.beforeArea, units)
  const parts = []
  if (row.changes.length) {
    const main = row.changes[0]
    const labels = {
      moved: 'Room moved',
      reshaped: 'Walls',
      height: 'Ceiling',
      name: 'Renamed',
      kind: 'Room type',
      finish: 'Floor finish',
      color: 'Color',
      label: 'Label',
    }
    parts.push(labels[main])
  }
  if (row.openings.length) parts.push(count(row.openings.length, 'opening'))
  if (row.items.length) parts.push(count(row.items.length, 'item'))
  return parts.join(' · ')
}

function Changes({ project, floor, report, units, selected, select, focus }) {
  const rows = useRef(new Map())
  const [list, setList] = useState(false)
  const showList = list || !!selected
  useEffect(() => {
    if (!selected) return
    setList(true)
    const row = rows.current.get(selected)
    if (row)
      row.scrollIntoView({
        block: row.offsetHeight > row.parentElement.clientHeight ? 'start' : 'nearest',
      })
  }, [selected])
  const empty = !report.rooms.length && !report.dimensions.length
  return (
    <aside className="sf-cmp-panel" aria-label="Layout changes" data-list={showList}>
      <div className="sf-cmp-tabs" role="group" aria-label="Change report">
        <button
          type="button"
          aria-pressed={!showList}
          onClick={() => {
            setList(false)
            select('')
          }}
        >
          Floor summary
        </button>
        <button type="button" aria-pressed={showList} onClick={() => setList(true)}>
          Changes <span>{report.rooms.length + report.dimensions.length}</span>
        </button>
      </div>
      <div className="sf-cmp-overview">
        <h2>Floor summary</h2>
        <Stats report={report} units={units} />
        <EstimateDelta project={project} floor={floor} />
      </div>
      <div className="sf-cmp-list">
        <h2>
          Room changes <span>{report.rooms.length}</span>
        </h2>
        {empty && (
          <p className="sf-cmp-clean">
            <Check size={17} /> This layout matches your baseline.
          </p>
        )}
        {report.rooms.map((row) => {
          const open = selected === row.id
          const delta = Number(areaNumber(row.afterArea - row.beforeArea, units))
          return (
            <div
              key={row.id}
              className="sf-cmp-row"
              data-open={open}
              ref={(node) => {
                if (node) rows.current.set(row.id, node)
                else rows.current.delete(row.id)
              }}
            >
              <button
                type="button"
                className="sf-cmp-change"
                onClick={() => select(open ? '' : row.id)}
                aria-expanded={open}
              >
                <span
                  className="sf-cmp-room-dot"
                  style={{ backgroundColor: (row.after || row.before).color }}
                />
                <span>
                  <strong>{roomName(row)}</strong>
                  <small>{description(row, units)}</small>
                </span>
                {row.status !== 'changed' ? (
                  <em className={row.status}>{titleCase(row.status)}</em>
                ) : (
                  !!delta && (
                    <em className={delta > 0 ? 'added' : 'removed'}>
                      {sign(delta) + areaLabel(Math.abs(row.afterArea - row.beforeArea), units)}
                    </em>
                  )
                )}
                <ChevronDown size={16} />
              </button>
              {open && (
                <div className="sf-cmp-details">
                  {row.status === 'changed' && (
                    <p>
                      {areaLabel(row.beforeArea, units)} <ArrowRight size={13} />{' '}
                      {areaLabel(row.afterArea, units)}
                    </p>
                  )}
                  <ul>
                    {row.changes.map((key) => (
                      <li key={key}>{roomDetail(row, key, units)}</li>
                    ))}
                    {row.openings.map((change) => (
                      <li key={change.id}>{featureDetail(row, change, true, units)}</li>
                    ))}
                    {row.items.map((change) => (
                      <li key={change.id}>{featureDetail(row, change, false, units)}</li>
                    ))}
                  </ul>
                  <button type="button" className="sf-link" onClick={() => focus(row)}>
                    <Focus size={15} /> Focus room
                  </button>
                </div>
              )}
            </div>
          )
        })}
        {!!report.dimensions.length && (
          <details className="sf-cmp-measure">
            <summary>{count(report.dimensions.length, 'measurement')} changed</summary>
            {report.dimensions.map(({ id, before, after, changes }) => {
              const len = (v) => lengthText(dist(v.a, v.b), units)
              return (
                <p key={id}>
                  {before && after
                    ? len(before) + ' → ' + len(after)
                    : titleCase(changes[0]) + ' · ' + len(after || before)}
                </p>
              )
            })}
          </details>
        )}
      </div>
    </aside>
  )
}

const MarkChanges = memo(function MarkChanges({ report, selected }) {
  const rows = selected ? report.rooms.filter((r) => r.id === selected) : report.rooms
  return (
    <g pointerEvents="none">
      {['before', 'after'].map((key) => {
        const prior = key === 'before'
        const ink = prior ? baselineInk : currentInk
        const line = (a, b, thick = false) => ({
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          stroke: ink,
          strokeWidth: thick ? 5 : 2.8,
          strokeDasharray: prior ? '6 4' : undefined,
          strokeLinecap: 'round',
          vectorEffect: 'non-scaling-stroke',
        })
        return (
          <g key={key}>
            {rows.map((row) => {
              const room = row[key]
              if (!room) return null
              const opposite = row[prior ? 'after' : 'before']
              const walls =
                !opposite || row.changes.includes('moved') || row.changes.includes('reshaped')
                  ? wallDifference(room.points, opposite?.points || [])
                  : []
              const detail = !prior && row.changes.length && !walls.length
              return (
                <g key={row.id}>
                  {(!opposite || !!detail) && (
                    <polygon
                      points={asString(room.points)}
                      fill={ink}
                      fillOpacity=".08"
                      stroke={detail ? ink : 'none'}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  {walls.map(([a, b], i) => (
                    <line key={i} {...line(a, b, true)} />
                  ))}
                  {row.openings.map((edit) => {
                    const o = edit[key]
                    if (!o) return null
                    const [a, b] = openingLine(room, o)
                    const hinge = o.flip ? b : a
                    const end = o.flip ? a : b
                    const leaf = { x: hinge.x + a.y - b.y, y: hinge.y + b.x - a.x }
                    return (
                      <g key={edit.id}>
                        <line {...line(a, b, true)} />
                        {o.type === 'door' && (
                          <path
                            d={`M${hinge.x} ${hinge.y} L${leaf.x} ${leaf.y} A${o.width} ${o.width} 0 0 ${o.flip ? 1 : 0} ${end.x} ${end.y}`}
                            stroke={ink}
                            strokeDasharray={prior ? '5 3' : undefined}
                            strokeWidth={2}
                            fill="none"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                      </g>
                    )
                  })}
                  {row.items.map((edit) => {
                    const a = edit[key]
                    return (
                      a && (
                        <rect
                          key={edit.id}
                          transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + a.angle + ')'}
                          x={-a.w / 2}
                          y={-a.d / 2}
                          width={a.w}
                          height={a.d}
                          rx=".05"
                          fill={ink}
                          fillOpacity={prior ? 0.07 : 0.12}
                          stroke={ink}
                          vectorEffect="non-scaling-stroke"
                          strokeWidth={2}
                          strokeDasharray={prior ? '5 3' : undefined}
                        />
                      )
                    )
                  })}
                </g>
              )
            })}
            {!selected &&
              report.dimensions.map(
                (edit) => edit[key] && <line key={edit.id} {...line(edit[key].a, edit[key].b)} />,
              )}
          </g>
        )
      })}
    </g>
  )
})

const Layer = memo(function Layer({ floor, units, box, scale, selected, overlay, prior = false }) {
  const active =
    selected &&
    (floor.rooms.find((r) => r.id === selected) ||
      overlay?.rooms.find((r) => r.id === selected)?.before)
  const selectedColor = prior || (overlay && !floor.rooms.includes(active)) ? baselineInk : currentInk
  return (
    <svg className="sf-cmp-layer" viewBox={box} aria-hidden="true">
      <g opacity={overlay ? 0.46 : 1}>
        <Drawing floor={floor} scale={scale} unit={units} prefs={overlay ? prefs : finishes} />
      </g>
      {overlay && <MarkChanges report={overlay} selected={selected} />}
      {active && (
        <polygon
          points={asString(active.points)}
          stroke={selectedColor}
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
          fill={selectedColor}
          fillOpacity=".045"
          pointerEvents="none"
        />
      )}
    </svg>
  )
})

function Wipe({ value, setValue }) {
  const drag = useRef(null)
  const onMove = (e) => {
    if (!drag.current || drag.current.id !== e.pointerId) return
    const { x, w, start } = drag.current
    setValue(clamp(start + ((e.clientX - x) * 100) / w, 0, 100))
  }
  const key = (e) => {
    const step = e.shiftKey ? 10 : 1
    const targets = {
      Home: 0,
      End: 100,
      ArrowRight: value + step,
      ArrowUp: value + step,
      ArrowLeft: value - step,
      ArrowDown: value - step,
      PageUp: value + 10,
      PageDown: value - 10,
    }
    if (!Object.hasOwn(targets, e.key)) return
    e.preventDefault()
    setValue(clamp(targets[e.key], 0, 100))
  }
  return (
    <div
      role="slider"
      aria-label="Before and after divider"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={Math.round(value) + '% before, ' + Math.round(100 - value) + '% current'}
      tabIndex={0}
      className="sf-cmp-wipe"
      style={{ left: value + '%' }}
      onKeyDown={key}
      onPointerDown={(e) => {
        if (e.button !== 0 || drag.current) return
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = {
          id: e.pointerId,
          x: e.clientX,
          w: e.currentTarget.parentElement.clientWidth,
          start: value,
        }
      }}
      onPointerMove={onMove}
      onLostPointerCapture={() => {
        drag.current = null
      }}
    >
      <span>
        <ArrowLeftRight size={18} />
      </span>
    </div>
  )
}

function PlanCanvas({ floor, units, report, selected, select, focus, resetFocus }) {
  const before = floor.baseline
  const [mode, setMode] = useState('swipe')
  const [value, setValue] = useState(50)
  const [size, setSize] = useState({ w: 800, h: 540 })
  const [position, setPosition] = useState(null)
  const ref = useRef(null)
  const hand = useRef(null)
  const touches = useRef(new Map())
  const extent = useMemo(() => compareBounds(before, floor), [before, floor])
  const side = before && mode === 'side'
  const stacked = side && size.h > size.w * 0.95
  const width = Math.max(1, side && !stacked ? size.w / 2 : size.w)
  const height = Math.max(1, stacked ? size.h / 2 : size.h)
  const pad = Math.min(42, Math.max(12, Math.min(width, height) * 0.065))
  const fit = (b) =>
    Math.max(
      0.001,
      Math.min(
        Math.max(1, width - 2 * pad) / Math.max(0.3, b.w + 0.2),
        Math.max(1, height - 2 * pad) / Math.max(0.3, b.d + 0.2),
      ),
    )
  const overview = fit(extent)
  const centered = (b) => ({ x: b.x + b.w / 2, y: b.y + b.d / 2 })
  const home = centered(extent)
  const camera = position || { ...home, z: 1 }
  const scale = overview * camera.z
  const box = [
    camera.x - width / scale / 2,
    camera.y - height / scale / 2,
    width / scale,
    height / scale,
  ].join(' ')
  const layers = { units, box, scale, selected }

  useLayoutEffect(() => {
    const watcher = new ResizeObserver(([entry]) => {
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    watcher.observe(ref.current)
    return () => watcher.disconnect()
  }, [])
  useEffect(() => {
    if (!focus) return
    if (focus.id !== selected) {
      setPosition(null)
      resetFocus()
      return
    }
    const box = bounds([...(focus.before?.points || []), ...(focus.after?.points || [])])
    move(centered(box).x, centered(box).y, clamp((fit(box) / overview) * 0.82, 1, 16))
  }, [focus, width, height, selected])
  function move(x, y, z) {
    if (z <= 1) {
      setPosition(null)
      return
    }
    const dx = Math.max(0, (extent.w + 0.2 - (width - 2 * pad) / (overview * z)) / 2)
    const dy = Math.max(0, (extent.d + 0.2 - (height - 2 * pad) / (overview * z)) / 2)
    setPosition({ z, x: clamp(x, home.x - dx, home.x + dx), y: clamp(y, home.y - dy, home.y + dy) })
  }
  function zoom(multiplier, pivot = { x: 0, y: 0 }, initial = camera, offset = pivot) {
    const z = clamp(initial.z * multiplier, 1, 16)
    move(
      initial.x + pivot.x / (overview * initial.z) - offset.x / (overview * z),
      initial.y + pivot.y / (overview * initial.z) - offset.y / (overview * z),
      z,
    )
  }
  function local(e) {
    const r = ref.current.getBoundingClientRect()
    return {
      x: ((e.clientX - r.left) % width) - width / 2,
      y: ((e.clientY - r.top) % height) - height / 2,
    }
  }
  useEffect(() => {
    const node = ref.current
    const wheel = (e) => {
      e.preventDefault()
      zoom(Math.exp(-e.deltaY * 0.002), local(e))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })
  function down(e) {
    if (e.button !== 0 || touches.current.size >= 2) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const start = { x: e.clientX, y: e.clientY }
    touches.current.set(e.pointerId, start)
    if (touches.current.size === 2) {
      const [a, b] = touches.current.values()
      const m = mix(a, b, 0.5)
      hand.current = {
        camera,
        pinch: Math.max(1, dist(a, b)),
        start: m,
        pivot: local({ clientX: m.x, clientY: m.y }),
      }
    } else {
      let room = e.target.closest('[data-room]')?.dataset.room
      // The changes overlay has no current SVG room underneath a removed footprint.
      if (mode === 'overlay' && report && !report.rooms.some((r) => r.id === room)) {
        const cursor = local(e)
        const point = { x: camera.x + cursor.x / scale, y: camera.y + cursor.y / scale }
        room = report.rooms.find((r) => r.before && inside(point, r.before.points))?.id
      }
      hand.current = { start, camera, room }
    }
  }
  function drag(e) {
    const gesture = hand.current
    if (!gesture || !touches.current.has(e.pointerId)) return
    const p = { x: e.clientX, y: e.clientY }
    touches.current.set(e.pointerId, p)
    if (gesture.pinch) {
      if (touches.current.size !== 2) return
      const [a, b] = touches.current.values()
      const mid = mix(a, b, 0.5)
      const { pivot, start } = gesture
      zoom(dist(a, b) / gesture.pinch, pivot, gesture.camera, {
        x: pivot.x + mid.x - start.x,
        y: pivot.y + mid.y - start.y,
      })
    } else if (dist(gesture.start, p) > 4 || gesture.pan) {
      gesture.pan = true
      move(
        gesture.camera.x + (gesture.start.x - p.x) / (overview * gesture.camera.z),
        gesture.camera.y + (gesture.start.y - p.y) / (overview * gesture.camera.z),
        gesture.camera.z,
      )
    }
  }
  function up(e) {
    const gesture = hand.current
    if (!touches.current.delete(e.pointerId) || !gesture) return
    if (!touches.current.size) {
      if (!gesture.pinch && !gesture.pan && e.type === 'pointerup') {
        const id = report?.rooms.find((r) => r.id === gesture.room)?.id
        if (id || selected) select(id === selected ? '' : id || '')
      }
      hand.current = null
    }
  }
  function reset() {
    setPosition(null)
    setValue(50)
    resetFocus()
  }
  function key(e) {
    if (e.target !== ref.current) return
    if (e.key === 'Home' || e.key === '0') reset()
    else if (e.key === '+' || e.key === '=') zoom(1.3)
    else if (e.key === '-') zoom(1 / 1.3)
    else if (e.key === 'Escape') select('')
    else {
      const delta = { ArrowLeft: [-32, 0], ArrowRight: [32, 0], ArrowUp: [0, -32], ArrowDown: [0, 32] }[
        e.key
      ]
      if (!delta) return
      move(camera.x + delta[0] / scale, camera.y + delta[1] / scale, camera.z)
    }
    e.preventDefault()
  }
  const swipe = before && mode === 'swipe'
  const overlay = before && mode === 'overlay'
  return (
    <section className="sf-cmp-stage" aria-label="Plan comparison">
      <div className="sf-cmp-controls">
        {before ? (
          <div role="group" aria-label="Comparison mode" className="sf-cmp-modes">
            {modes.map(([id, text, I]) => (
              <button
                type="button"
                key={id}
                aria-label={text}
                aria-pressed={mode === id}
                title={text}
                onClick={() => setMode(id)}
              >
                <I size={16} /> <span>{text}</span>
              </button>
            ))}
          </div>
        ) : (
          <strong>Current layout</strong>
        )}
        <div className="sf-cmp-scale">
          <Icon icon={Minus} title="Zoom out" disabled={camera.z <= 1} onClick={() => zoom(1 / 1.3)} />
          <button type="button" title="Reset zoom" onClick={reset}>
            {Math.round(camera.z * 100)}%
          </button>
          <Icon icon={Plus} title="Zoom in" disabled={camera.z >= 16} onClick={() => zoom(1.3)} />
          <Icon icon={Maximize} title="Fit plans" onClick={reset} />
        </div>
      </div>
      {before && (
        <div className="sf-cmp-key">
          {overlay ? (
            <>
              <span className="old">
                <i /> Before
              </span>
              <span className="new">
                <i /> Current
              </span>
              {selected && (
                <button type="button" className="sf-link" onClick={() => select('')}>
                  All changes <X size={14} />
                </button>
              )}
            </>
          ) : (
            <>
              <span title={before.name}>
                <i />{' '}
                <b>
                  {stacked ? 'Top · ' : ''}
                  {before.name}
                </b>
              </span>
              <span className="new">
                <i /> {stacked ? 'Bottom · ' : ''}Current
              </span>
            </>
          )}
        </div>
      )}
      <div
        ref={ref}
        tabIndex={0}
        role="group"
        aria-label="Plan preview. Use plus or minus to zoom and arrow keys to pan."
        className={
          'sf-cmp-preview' +
          (side ? ' side' : '') +
          (stacked ? ' stacked' : '') +
          (camera.z > 1 ? ' zoomed' : '')
        }
        onPointerDown={down}
        onPointerMove={drag}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={up}
        onKeyDown={key}
      >
        {before && !overlay && (
          <div
            className="sf-cmp-sheet"
            style={swipe ? { clipPath: 'inset(0 ' + (100 - value) + '% 0 0)' } : undefined}
          >
            <Layer floor={before} prior {...layers} />
          </div>
        )}
        <div
          className="sf-cmp-sheet"
          style={swipe ? { clipPath: 'inset(0 0 0 ' + value + '%)' } : undefined}
        >
          <Layer floor={floor} {...layers} overlay={overlay ? report : null} />
        </div>
        {swipe && <Wipe value={value} setValue={setValue} />}
        {!before && !floor.rooms.length && (
          <div className="sf-cmp-blank">
            <SquareDashed size={40} />
            No rooms on this floor
          </div>
        )}
      </div>
      <div className="sf-cmp-hint">
        {swipe
          ? 'Drag the divider to compare'
          : overlay
            ? 'Select a changed room to isolate its changes'
            : side
              ? 'Both plans pan and zoom together'
              : 'Current floor preview'}
      </div>
    </section>
  )
}

function BaselineForm({ floor, saveBaseline, cancel }) {
  const [name, setName] = useState(floor.baseline ? 'Updated layout' : 'Before renovation')
  return (
    <form
      className="sf-form sf-cmp-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) saveBaseline(name.trim())
      }}
    >
      <label>
        Baseline name
        <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={70} />
      </label>
      <footer>
        {cancel && (
          <button type="button" className="sf-secondary" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="sf-primary" disabled={!name.trim() || !floor.rooms.length}>
          <Save size={16} /> {floor.baseline ? 'Replace baseline' : 'Save baseline'}
        </button>
      </footer>
    </form>
  )
}

function BaselineActions({ floor, action, setAction, saveBaseline, restoreBaseline, clearBaseline }) {
  const baseline = floor.baseline
  const close = () => setAction('')
  const choices = [
    [
      'replace',
      'Replace baseline',
      Save,
      'Save the current layout as the new reference. This replaces the existing baseline.',
    ],
    [
      'restore',
      'Restore baseline',
      RotateCcw,
      'Replace the current rooms, furniture, openings and measurements with the saved layout. Existing field notes must fit their original rooms. Rates and other floors stay unchanged. Measured costs recalculate.',
    ],
    [
      'clear',
      'Clear baseline',
      Trash2,
      'Remove this saved comparison. The current floor and all its contents stay as they are.',
    ],
  ]
  const choice = choices.find(([id]) => id === action)
  return (
    <Modal title={choice?.[1] || 'Manage baseline'} close={close}>
      <div className="sf-cmp-modal" onKeyDown={(event) => event.stopPropagation()}>
        <div className="sf-cmp-reference">
          <History size={17} />
          <div>
            <strong>{baseline.name}</strong>
            <small>
              {baseline.created ? 'Saved ' + describeDate(baseline.created) : 'Sample layout'}
            </small>
          </div>
        </div>
        {choice ? (
          <>
            <p>{choice[3]}</p>
            {action === 'replace' ? (
              <BaselineForm
                floor={floor}
                saveBaseline={(name) => {
                  saveBaseline(name)
                  close()
                }}
                cancel={close}
              />
            ) : (
              <div className="sf-cmp-confirm">
                <button type="button" className="sf-secondary" onClick={close}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={'sf-primary' + (action === 'clear' ? ' danger' : '')}
                  onClick={() => {
                    close()
                    if (action === 'restore') restoreBaseline()
                    else clearBaseline()
                  }}
                >
                  {choice[1]}
                </button>
              </div>
            )}
          </>
        ) : (
          choices.map(([id, title, Icon]) => (
            <button
              type="button"
              disabled={id === 'replace' && !floor.rooms.length}
              key={id}
              className={'sf-cmp-action' + (id === 'clear' ? ' danger' : '')}
              onClick={() => setAction(id)}
            >
              <Icon size={17} />
              {title}
              <ChevronRight size={16} />
            </button>
          ))
        )}
      </div>
    </Modal>
  )
}

export default function Compare(props) {
  return (
    <FloorCompare key={props.floor.id + '-' + (props.floor.baseline?.created ?? 'empty')} {...props} />
  )
}

function FloorCompare({
  project,
  floor,
  units,
  saveBaseline,
  clearBaseline,
  restoreBaseline,
  onFloor,
  onClose,
}) {
  const [action, setAction] = useState('')
  const [selected, select] = useState('')
  const [focus, setFocus] = useState(null)
  const baseline = floor.baseline
  const report = useMemo(() => (baseline ? compareLayouts(baseline, floor) : null), [baseline, floor])
  const selectedId = report?.rooms.some((r) => r.id === selected) ? selected : ''
  return (
    <section className="sf-cmp" aria-label={'Renovation comparison for ' + project.name}>
      <header className="sf-cmp-head">
        <Icon title="Back to floor plan" icon={ArrowLeft} onClick={onClose} />
        <h1>Compare</h1>
        {onFloor && project.floors.length > 1 ? (
          <label className="sf-cmp-floor">
            <select
              aria-label="Compare floor"
              value={floor.id}
              onChange={(event) => onFloor(event.target.value)}
              title={floor.name}
            >
              {project.floors.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </label>
        ) : (
          <span>{floor.name}</span>
        )}
        {baseline && (
          <button
            type="button"
            aria-label="Manage baseline"
            className="sf-secondary"
            onClick={() => setAction('manage')}
          >
            <History size={16} />
            <span>Manage baseline</span>
          </button>
        )}
      </header>
      <div className="sf-cmp-body">
        <PlanCanvas
          {...{ floor, units, report, select, focus }}
          selected={selectedId}
          resetFocus={() => setFocus(null)}
        />
        {baseline ? (
          <Changes
            project={project}
            floor={floor}
            report={report}
            units={units}
            selected={selectedId}
            select={select}
            focus={(row) => setFocus({ ...row })}
          />
        ) : (
          <aside className="sf-cmp-setup">
            <div className="sf-cmp-symbol">
              <GitCompare size={25} />
            </div>
            <h2>Save a baseline</h2>
            {floor.rooms.length ? (
              <>
                <p>
                  Save this floor to compare walls, openings, furniture and finishes as you renovate.
                </p>
                <small>Photos, field notes and costs are excluded.</small>
                <BaselineForm floor={floor} saveBaseline={saveBaseline} />
              </>
            ) : (
              <>
                <p>Add your first room before saving the existing layout.</p>
                <button type="button" className="sf-primary" onClick={onClose}>
                  Back to floor plan <ArrowRight size={15} />
                </button>
              </>
            )}
          </aside>
        )}
      </div>
      {baseline && action && (
        <BaselineActions
          {...{ floor, action, setAction, saveBaseline, clearBaseline, restoreBaseline }}
        />
      )}
    </section>
  )
}
