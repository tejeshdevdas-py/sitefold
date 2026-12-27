import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Drawing, asString, labelCenter } from './Drawing.jsx'
import { area, areaText, bounds, clamp, dist, edges, lengthText, mix } from './geometry.js'
import './mergePreview.css'

const prefs = { style: 'finishes', furniture: true }
const empty = []
const methods = { door: 'Door', passage: 'Passage', wall: 'Wall', manual: 'Manual match' }
const translate = ({ x, y }) => 'translate(' + x + ' ' + y + ')'

function useSize(ref) {
  const [size, setSize] = useState({ width: 360, height: 300 })
  useLayoutEffect(() => {
    const node = ref.current
    const update = () => {
      const { clientWidth: width, clientHeight: height } = node
      if (width && height)
        setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])
  return size
}

// Keep labels on the same side of a concave outline as the room's label point.
function captionFor(room, point, scale, units, active) {
  const center = labelCenter(room)
  let left = -Infinity,
    right = Infinity
  for (const [a, b] of edges(room.points)) {
    if (a.y > center.y === b.y > center.y) continue
    const x = a.x + ((center.y - a.y) * (b.x - a.x)) / (b.y - a.y)
    if (x < center.x) left = Math.max(left, x)
    else right = Math.min(right, x)
  }
  const width = (right - left) * scale
  const box = bounds(room.points)
  const height = box.d * scale
  if (!active && (width < 16 || height < 13)) return null
  const name = room.name || 'Room'
  const letters = Array.from(name)
  const font = clamp((width - 12) / (0.57 * letters.length), 10, 13)
  const chars = Math.max(1, Math.floor((width - 12) / (font * 0.57) + 0.01))
  const short =
    chars >= letters.length ? name : chars < 4 ? letters[0] : letters.slice(0, chars - 1).join('') + '…'
  const value = areaText(area(room.points), units)
  const both = height > 44 && width > value.length * 6 + 14
  const halfWidth = Math.max(short.length * font * 0.285, both ? value.length * font * 0.23 : 0)
  const halfHeight = both ? font : font * 0.55
  const inset = Math.min((halfWidth + 11) / scale, (right - left) / 2)
  const yInset = Math.min((halfHeight + 11) / scale, box.d / 2)
  const pos = point({
    x: clamp(center.x, left + inset, right - inset),
    y: clamp(center.y, box.y + yInset, box.b - yInset),
  })
  return { id: room.id, pos, halfWidth, halfHeight, active, font, short, both, value }
}

function Caption({ data: { pos, active, font, short, both, value } }) {
  return (
    <g transform={translate(pos)} className="sf-mp-caption" textAnchor="middle">
      <text
        fontSize={font}
        fontWeight="680"
        y={both ? -1 : font * 0.35}
        fill={active ? '#00594a' : '#253739'}
      >
        {short}
      </text>
      {both && (
        <text fontSize={font * 0.87} y={font} fontWeight="510" fill="#435859">
          {value}
        </text>
      )}
    </g>
  )
}

function Join({ join, point, names, units }) {
  const { a, b, roomId, otherId, method, review } = join
  const start = point(a),
    end = point(b)
  const color = review ? '#b2670a' : '#077d67'
  return (
    <g>
      <title>
        {methods[method]} · {names.get(roomId)} ↔ {names.get(otherId)} · {lengthText(dist(a, b), units)}{' '}
        · {review ? 'Review alignment' : 'Matched'}
      </title>
      <line
        x1={start.x}
        y1={start.y}
        x2={end.x}
        y2={end.y}
        stroke={color}
        strokeWidth={3}
        strokeLinecap="round"
        strokeDasharray={review ? '4 4' : undefined}
      />
      <g transform={translate(mix(start, end, 0.5))}>
        <circle r={9} fill={color} stroke="white" strokeWidth={1.8} />
        <path
          d={review ? 'M0 -4V.5 M0 3.8v.1' : 'M-3.5 0l2.4 2.5 4.7-5'}
          fill="none"
          stroke="white"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </g>
  )
}

// Offset numbers in screen pixels. For short segments try alternate positions
// before covering a join marker or another wall number.
function WallNumbers({ room, point, joins, units, captions }) {
  const taken = joins.map((j) => point(mix(j.a, j.b, 0.5)))
  return edges(room.points).map(([a, b], i) => {
    const len = dist(a, b)
    const x = (b.x - a.x) / len,
      y = (b.y - a.y) / len
    let mid,
      badge,
      score = Infinity
    choose: for (const offset of [22, -22]) {
      for (const t of [0.5, 0.27, 0.73, 0.11, 0.89]) {
        const anchor = point(mix(a, b, t))
        const candidate = { x: anchor.x + y * offset, y: anchor.y - x * offset }
        const crowded = taken.some((p) => dist(p, candidate) < 22)
        const obscures = captions.some(
          ({ pos, halfWidth, halfHeight }) =>
            Math.abs(pos.x - candidate.x) < halfWidth + 12 &&
            Math.abs(pos.y - candidate.y) < halfHeight + 12,
        )
        const cost =
          (crowded ? 4 : 0) + (obscures ? 2 : 0) + (taken.some((p) => dist(p, anchor) < 11) ? 1 : 0)
        if (cost < score) {
          mid = anchor
          badge = candidate
          score = cost
          if (!cost) break choose
        }
      }
    }
    taken.push(badge)
    return (
      <g key={i}>
        <title>
          Wall {i + 1} · {lengthText(len, units)}
        </title>
        <line x1={mid.x} y1={mid.y} x2={badge.x} y2={badge.y} stroke="#006e5b" strokeWidth="1.5" />
        <circle cx={mid.x} cy={mid.y} r={2.2} fill="#006e5b" />
        <circle cx={badge.x} cy={badge.y} r={10} stroke="#087c68" strokeWidth="1.5" fill="#fff" />
        <text
          x={badge.x}
          y={badge.y + 3.6}
          textAnchor="middle"
          fill="#036a58"
          fontWeight="710"
          fontSize={i >= 99 ? 8 : i >= 9 ? 10 : 11}
        >
          {i + 1}
        </text>
      </g>
    )
  })
}

export default function MergePreview({
  rooms,
  anchors = empty,
  joins = empty,
  selected,
  onSelect,
  units = 'm',
  numberWalls = false,
}) {
  const ref = useRef(null)
  const { width, height } = useSize(ref)
  const floor = useMemo(() => ({ rooms: [...anchors, ...rooms], dimensions: [] }), [anchors, rooms])
  const box = useMemo(() => bounds(floor.rooms.flatMap((r) => r.points)), [floor])
  const active = floor.rooms.find((r) => r.id === selected)
  const names = new Map(floor.rooms.map((r) => [r.id, r.name || 'Room']))
  const pad = numberWalls && active ? 38 : 19
  const scale = Math.max(0.001, Math.min((width - 2 * pad) / box.w, (height - 2 * pad) / box.d))
  const offset = {
    x: width / 2 - (box.x + box.w / 2) * scale,
    y: height / 2 - (box.y + box.d / 2) * scale,
  }
  const point = ({ x, y }) => ({ x: offset.x + x * scale, y: offset.y + y * scale })
  const captions = floor.rooms
    .map((room) => captionFor(room, point, scale, units, room === active))
    .filter(Boolean)

  return (
    <div ref={ref} className="sf-merge-preview">
      <svg viewBox={'0 0 ' + width + ' ' + height} role="group" aria-label="Merged floor preview">
        <g transform={translate(offset) + ' scale(' + scale + ')'}>
          <g pointerEvents="none" aria-hidden="true">
            <Drawing floor={floor} scale={scale} unit={units} prefs={prefs} />
          </g>
          {floor.rooms.map((room, index) => {
            const fixed = index < anchors.length
            const label =
              names.get(room.id) +
              ' · ' +
              areaText(area(room.points), units) +
              (fixed ? ' · Existing room' : '')
            return (
              <polygon
                key={room.id}
                points={asString(room.points)}
                role="button"
                tabIndex={0}
                className="sf-mp-room"
                aria-label={label}
                aria-pressed={room.id === selected}
                data-room={room.id}
                data-existing={fixed}
                vectorEffect="non-scaling-stroke"
                onClick={() => onSelect(room.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    e.stopPropagation()
                    onSelect(room.id)
                  }
                }}
              >
                <title>{label}</title>
              </polygon>
            )
          })}
        </g>
        <g pointerEvents="none">
          {captions.map((caption) => (
            <Caption key={caption.id} data={caption} />
          ))}
          {numberWalls && active && (
            <WallNumbers room={active} point={point} joins={joins} units={units} captions={captions} />
          )}
          {joins.map((join, i) => (
            <Join key={i} join={join} point={point} names={names} units={units} />
          ))}
        </g>
      </svg>
    </div>
  )
}
