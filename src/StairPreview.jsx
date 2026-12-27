import { bounds, openingLine } from './geometry.js'
import { Furniture } from './Furniture.jsx'

const outline = (r) => r.points.map((p) => p.x + ',' + p.y).join(' ')
const number = (n) => String(n + 1).padStart(2, '0')
function Flight({ item: a, paired, overlay }) {
  const x = -a.w / 2,
    y = -a.d / 2
  const ink = paired ? '#994414' : '#705e48'
  return (
    <g transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + a.angle + ')'}>
      <rect
        x={x}
        y={y}
        width={a.w}
        height={a.d}
        rx=".05"
        fill={paired ? '#ffbf6a' : '#ffe6c6'}
        stroke={ink}
        strokeWidth=".055"
      />
      {Array.from({ length: 11 }, (_, i) => (
        <path
          key={i}
          d={'M ' + (x + (a.w * (i + 1)) / 12) + ' ' + y + 'v' + a.d}
          stroke={ink}
          opacity=".68"
          strokeWidth=".025"
        />
      ))}
      <path
        d={'M ' + x * 0.77 + ' 0 H ' + -x * 0.73 + ' m-.23 -.16 .23 .16 -.23 .16'}
        stroke={ink}
        strokeWidth={overlay ? 0.05 : 0.07}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  )
}

function Survey({ level, upper, overlay, pairs, unit }) {
  const ink = upper ? '#086e60' : '#526886'
  const showContents = level.rooms.reduce((n, r) => n + r.items.length, 0) < 240
  return (
    <>
      {!overlay && (
        <g
          transform={'translate(0 ' + unit * 0.31 + ')'}
          fill="#b5c8c0"
          stroke="#90a69d"
          strokeWidth=".05"
        >
          {level.rooms.map((r) => (
            <polygon key={r.id} points={outline(r)} />
          ))}
        </g>
      )}
      {level.rooms.map((r) => (
        <g key={r.id}>
          <polygon
            points={outline(r)}
            stroke="none"
            fill={overlay ? ink : r.color}
            fillOpacity={overlay ? 0.09 : 1}
          />
          {!overlay &&
            showContents &&
            r.items.map((a) => a.type !== 'stairs' && <Furniture key={a.id} data={a} />)}
        </g>
      ))}
      {level.rooms.map((r) => (
        <polygon
          key={r.id}
          points={outline(r)}
          stroke={overlay ? ink : '#344f50'}
          strokeWidth={overlay ? 0.058 : 0.087}
          strokeLinejoin="round"
          strokeDasharray={overlay && !upper ? '.18 .12' : undefined}
          fill="none"
        />
      ))}
      {!overlay &&
        level.rooms.flatMap((r) =>
          r.openings.map((o) => {
            const [a, b] = openingLine(r, o)
            return (
              <line
                key={o.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                strokeWidth=".105"
                stroke={o.type === 'window' ? '#78b0c1' : '#fffdf5'}
              />
            )
          }),
        )}
      {level.rooms.flatMap((r) =>
        r.items
          .filter((a) => a.type === 'stairs')
          .map((a) => <Flight key={a.id} item={a} paired={pairs.has(a.id)} overlay={overlay} />),
      )}
    </>
  )
}

export default function StairPreview({ floors, steps, index, overlay }) {
  const start = overlay ? index : Math.max(0, Math.min(index - 1, floors.length - 4))
  const levels = floors.slice(start, start + (overlay ? 2 : 4))
  const points = levels.flatMap((f) => f.rooms.flatMap((r) => r.points))
  if (!points.length) return <p>Add a room to start the preview.</p>
  const project = ({ x, y }) =>
    overlay ? { x, y } : { x: 0.88 * x - 0.58 * y, y: 0.24 * x + 0.39 * y }
  const b = bounds(points.map(project))
  const unit = Math.max(b.w, b.d) / 31
  const gap = b.d + unit * 1.35
  const lift = (i) => (overlay ? 0 : -gap * i)
  const top = b.y + lift(levels.length - 1)
  const margin = overlay ? 1.3 : 3.5
  const viewport = [
    b.x - margin * unit,
    top - unit * 1.1,
    b.w + (margin + 1.3) * unit,
    b.b - top + 2.55 * unit,
  ]
  const stairs = new Map(
    levels.flatMap((f) =>
      f.rooms.flatMap((r) => r.items.filter((a) => a.type === 'stairs').map((a) => [a.id, a])),
    ),
  )
  const ids = new Set()
  const traces = []
  if (overlay)
    steps[index]?.selected?.pairs.forEach((p) => {
      ids.add(p.lowerItemId)
      ids.add(p.upperItemId)
    })
  else
    levels.slice(1).forEach((_, i) => {
      for (const { lowerItemId: a, upperItemId: b } of steps[start + i].selected?.pairs || []) {
        if (!stairs.has(a) || !stairs.has(b)) continue
        ids.add(a)
        ids.add(b)
        const l = project(stairs.get(a)),
          u = project(stairs.get(b))
        traces.push({
          a: { ...l, y: l.y + lift(i) },
          b: { ...u, y: u.y + lift(i + 1) },
          hot: i + start === index,
        })
      }
    })
  return (
    <svg
      viewBox={viewport.join(' ')}
      role="img"
      aria-label={
        overlay
          ? 'Overlaid floor outlines and stair positions'
          : 'Exploded preview of staircase connections'
      }
    >
      {levels.map((f, i) => {
        const active = i + start === index || i + start === index + 1
        const x = b.x - unit * 2,
          y = b.y + lift(i) + b.d * 0.5
        return (
          <g key={f.id} opacity={active ? 1 : 0.66}>
            <title>{f.name}</title>
            <g
              transform={
                overlay ? undefined : 'translate(0 ' + lift(i) + ') matrix(.88 .24 -.58 .39 0 0)'
              }
            >
              <Survey level={f} upper={i === 1} overlay={overlay} pairs={ids} unit={unit} />
            </g>
            {!overlay && (
              <g transform={'translate(' + x + ' ' + y + ')'}>
                <rect
                  x={-unit * 1.2}
                  y={-unit}
                  width={unit * 2.4}
                  height={unit * 2}
                  rx={unit * 0.5}
                  fill={active ? '#116c60' : '#667772'}
                />
                <text y={unit * 0.33} textAnchor="middle" fill="white" fontWeight="650" fontSize={unit}>
                  {number(i + start)}
                </text>
              </g>
            )}
          </g>
        )
      })}
      {traces.map(({ a, b, hot }, i) => (
        <g key={i} opacity={hot ? 1 : 0.75}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#fff9ee" strokeWidth={unit * 0.34} />
          <line
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="#ac5519"
            strokeWidth={unit * 0.16}
            strokeDasharray={unit * 0.32 + ' ' + unit * 0.2}
          />
          {[a, b].map(({ x, y }, k) => (
            <circle
              key={k}
              cx={x}
              cy={y}
              r={unit * 0.29}
              fill="#b65c1c"
              stroke="#fff5df"
              strokeWidth={unit * 0.12}
            />
          ))}
        </g>
      ))}
    </svg>
  )
}
