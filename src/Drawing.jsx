import { memo, useMemo, useId } from 'react'
import { SurfaceDefs } from './Surfaces.jsx'
import { roomFinish } from './finishes.js'
import { Furniture } from './Furniture.jsx'
import { area, areaText, bounds, center, dist, lengthText, openingLine } from './geometry.js'

export const defaults = {
  dimensions: true,
  labels: true,
  furniture: true,
  notes: true,
  grid: true,
  underlay: true,
}
export const asString = (pts) => pts.map((p) => p.x + ',' + p.y).join(' ')
export const floorBounds = (floor) =>
  bounds(floor.rooms.flatMap((r) => r.points).concat(floor.dimensions.flatMap((d) => [d.a, d.b])))
export const labelCenter = (r) => r.label || center(r.points)
const ink = '#303b41'
function Opening({ room, o, active }) {
  const [a, b] = openingLine(room, o)
  const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  const w = o.width,
    color = active ? '#09836e' : '#647375'
  return (
    <g
      transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + deg + ')'}
      data-opening={o.id}
      data-room={room.id}
    >
      <rect x="0" y="-.097" width={w} height=".194" fill={active ? '#adf0db' : 'white'} />
      {o.type === 'window' && (
        <g stroke={active ? color : ink} strokeWidth=".019">
          <path d={'M0 -.068H' + w + 'V.068H0Z'} fill="#e1f4fa" />
          <path d={'M0 0H' + w + 'M.055 -.068V.068 M' + (w - 0.055) + ' -.068V.068'} fill="none" />
          {w >= 1.4 && <path d={'M' + w / 2 + ' -.068V.068'} />}
        </g>
      )}
      {o.type === 'door' && (
        <g transform={o.flip ? 'translate(' + w + ' 0) scale(-1 1)' : ''} stroke={color} fill="none">
          <path
            d={'M0 ' + w + 'A' + w + ' ' + w + ' 0 0 0 ' + w + ' 0'}
            strokeWidth={active ? 0.036 : 0.016}
          />
          <rect x=".005" y="0" width=".047" height={w} fill="white" strokeWidth=".017" />
        </g>
      )}
      <rect x="0" y="-.165" width={w} height=".33" fill="transparent" />
    </g>
  )
}
const RoomLayer = memo(function RoomLayer({ r, active, style, prefix }) {
  const fill =
    style === 'finishes'
      ? 'url(#' + prefix + roomFinish(r) + ')'
      : style === 'outline'
        ? '#fff'
        : r.color
  return (
    <g data-room={r.id}>
      <polygon points={asString(r.points)} fill={fill} className="sf-polygon" />
      {active && <polygon points={asString(r.points)} fill="#06997812" />}
    </g>
  )
})
const Contents = memo(function Contents({ r, selected, shadows, furniture }) {
  return (
    <g data-room={r.id}>
      {r.items.map(
        (a) =>
          (furniture || a.type === 'stairs') && (
            <g key={a.id} data-item={a.id}>
              {shadows && !['rug', 'plant', 'dining'].includes(a.type) && (
                <rect
                  x={-a.w / 2}
                  y={-a.d / 2}
                  width={a.w}
                  height={a.d}
                  rx=".07"
                  fill="#36270f"
                  opacity=".12"
                  pointerEvents="none"
                  transform={
                    'translate(' + (a.x + 0.035) + ' ' + (a.y + 0.048) + ') rotate(' + a.angle + ')'
                  }
                />
              )}
              <Furniture data={a} selected={a.id === selected} />
            </g>
          ),
      )}
    </g>
  )
})
const Walls = memo(function Walls({ r }) {
  return (
    <polygon
      points={asString(r.points)}
      fill="none"
      stroke={ink}
      strokeWidth=".147"
      strokeLinejoin="miter"
      data-room={r.id}
    />
  )
})
// Keep hit areas in screen pixels and underneath the openings. The active
// room wins ties when both sides of a partition are selectable.
const WallTargets = memo(function WallTargets({ r, active, linked }) {
  return (
    <g data-room={r.id} className="sf-wall-targets">
      {r.points.map((a, i) => {
        const b = r.points[(i + 1) % r.points.length]
        const deg = Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 4) / Math.PI)
        const axis = ['ns', 'nesw', 'ew', 'nwse'][(deg + 4) % 4]
        const line = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, vectorEffect: 'non-scaling-stroke' }
        return (
          <g key={i} data-wall={i} data-axis={axis}>
            <line {...line} className="sf-wall-hit" />
            <line
              {...line}
              className={'sf-wall-ink' + (i === active ? ' active' : linked?.has(i) ? ' linked' : '')}
            />
          </g>
        )
      })}
    </g>
  )
})
const Openings = memo(function Openings({ r, selected }) {
  return r.openings.map((o) => <Opening key={o.id} room={r} o={o} active={selected === o.id} />)
})
const RoomLabel = memo(function RoomLabel({ r, unit, scale, knockout }) {
  const { x, y } = labelCenter(r),
    max = Math.min(0.445, Math.max(0.198, (scale < 40 ? 10 : 14.4) / scale))
  const font = Math.min(max, Math.max(0.13, (bounds(r.points).w - 0.2) / (0.58 * r.name.length)))
  return (
    <g
      textAnchor="middle"
      data-room={r.id}
      data-label="true"
      stroke={knockout ? '#ffffffb5' : undefined}
      strokeWidth={knockout ? font * 0.18 : undefined}
      strokeLinejoin="round"
      paintOrder="stroke"
      fill="#26353b"
      transform={'translate(' + x + ' ' + y + ')'}
    >
      <text fontSize={font} fontWeight="640" y={-font * 0.08}>
        {r.name.length > 26 ? r.name.slice(0, 25) + '…' : r.name}
      </text>
      <text fontSize={font * 0.87} fontWeight="480" y={font * 1.25} fill="#4a595f">
        {areaText(area(r.points), unit)}
      </text>
    </g>
  )
})
export function LineMeasure({ a, b, unit, scale, external = false, active = false }) {
  const len = dist(a, b)
  if (len < 0.01) return null
  let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
  const k = Math.max(0.6, Math.min(2.4, 66 / scale)),
    font = Math.min(0.18 * k, len / 4.5)
  const c = active ? '#007965' : external ? '#737f85' : '#006e5c'
  return (
    <g transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + deg + ')'} fill={c}>
      <g stroke={c} strokeWidth={0.012 * k}>
        <path
          d={
            'M0 0 H' +
            len +
            ' M0 ' +
            -0.095 * k +
            'V' +
            0.095 * k +
            ' M' +
            len +
            ' ' +
            -0.095 * k +
            'V' +
            0.095 * k
          }
        />
        <path
          strokeWidth={0.02 * k}
          d={
            'M' +
            -0.055 * k +
            ' ' +
            0.055 * k +
            'l' +
            0.11 * k +
            ' ' +
            -0.11 * k +
            ' M' +
            (len - 0.055 * k) +
            ' ' +
            0.055 * k +
            'l' +
            0.11 * k +
            ' ' +
            -0.11 * k
          }
        />
      </g>
      <g transform={'translate(' + len / 2 + ' 0) rotate(' + (Math.abs(deg) > 90 ? 180 : 0) + ')'}>
        <text
          y={-0.105 * k}
          textAnchor="middle"
          fontSize={font}
          fontWeight={external ? 480 : 650}
          stroke={external ? '#f8f9fa' : '#fff'}
          strokeWidth=".045"
          paintOrder="stroke"
        >
          {lengthText(len, unit)}
        </text>
      </g>
      {!external && <path d={'M0 0H' + len} stroke="transparent" strokeWidth=".3" />}
    </g>
  )
}
const Outline = memo(function Outline({ data, unit, scale }) {
  const { x, y, r, b } = bounds(data)
  const off = Math.min(0.65, Math.max(0.28, 29 / scale))
  return (
    <g pointerEvents="none">
      {['t', 'r', 'b', 'l'].map((side) => {
        const horiz = 'tb'.includes(side),
          pos = { t: y, r, b, l: x }[side],
          sign = 'tl'.includes(side) ? -1 : 1
        const vals = [
          ...new Set(
            data
              .filter((p) => Math.abs((horiz ? p.y : p.x) - pos) < 0.001)
              .map((p) => +(horiz ? p.x : p.y).toFixed(4)),
          ),
        ].sort((a, b) => a - b)
        const map = (p) => (horiz ? { x: p, y: pos + sign * off } : { x: pos + sign * off, y: p })
        return (
          <g key={side}>
            {vals.slice(1).map((v, i) => (
              <LineMeasure key={i} a={map(vals[i])} b={map(v)} unit={unit} external scale={scale} />
            ))}
          </g>
        )
      })}
    </g>
  )
})
export const Drawing = memo(function Drawing({
  floor,
  unit,
  scale,
  prefs = defaults,
  sel = {},
  interactive = false,
  wall,
}) {
  const rooms = floor.rooms,
    u = floor.underlay
  const prefix = 'sf-finish-' + useId().replace(/[^a-zA-Z0-9_-]/g, '') + '-'
  const style = prefs.style
  const data = useMemo(() => rooms.flatMap((r) => r.points), [rooms])
  const active = rooms.find((r) => r.id === sel.room)
  const linked = useMemo(
    () => new Map(Array.from(wall?.linked ?? [], ([r, edges]) => [r.id, edges])),
    [wall],
  )
  return (
    <>
      {style === 'finishes' && <SurfaceDefs prefix={prefix} />}
      {u && prefs.underlay && (
        <image
          href={u.src}
          x={u.x}
          y={u.y}
          width={u.w}
          height={u.h}
          transform={u.angle ? 'rotate(' + u.angle + ' ' + u.x + ' ' + u.y + ')' : undefined}
          opacity=".58"
          pointerEvents="none"
        />
      )}
      <g opacity={u && prefs.underlay ? 0.62 : 1}>
        {rooms.map((r) => (
          <RoomLayer key={r.id} r={r} active={active === r} style={style} prefix={prefix} />
        ))}
      </g>
      {rooms.map((r) => (
        <Contents
          key={r.id}
          r={r}
          furniture={prefs.furniture}
          shadows={style === 'finishes'}
          selected={active === r ? sel.item : null}
        />
      ))}
      {rooms.map((r) => (
        <Walls key={r.id} r={r} />
      ))}
      {interactive &&
        rooms.map((r) => r !== active && <WallTargets key={r.id} r={r} linked={linked.get(r.id)} />)}
      {interactive && active && (
        <WallTargets r={active} active={sel.wall} linked={linked.get(active.id)} />
      )}
      {rooms.map((r) => (
        <Openings key={r.id} r={r} selected={active === r ? sel.opening : null} />
      ))}
      {prefs.labels &&
        rooms.map((r) => (
          <RoomLabel key={r.id} r={r} unit={unit} scale={scale} knockout={style === 'finishes'} />
        ))}
      {prefs.dimensions && rooms.length > 0 && <Outline data={data} unit={unit} scale={scale} />}
      {floor.dimensions.map((l) => (
        <g key={l.id} data-dim={l.id}>
          <LineMeasure {...l} unit={unit} scale={scale} active={l.id === sel.dim} />
        </g>
      ))}
      {prefs.notes &&
        rooms.map((r) =>
          r.notes.map((n, i) => (
            <g
              key={n.id}
              data-room={r.id}
              data-note={n.id}
              transform={'translate(' + n.x + ' ' + n.y + ')'}
            >
              <circle
                r=".21"
                fill={n.status === 'Resolved' ? '#047957' : '#ce5b28'}
                stroke="white"
                strokeWidth=".035"
              />
              <text fill="white" fontWeight="700" fontSize=".2" textAnchor="middle" y=".07">
                {i + 1}
              </text>
            </g>
          )),
        )}
      {active && sel.wall != null && (
        <g pointerEvents="none">
          {[sel.wall, (sel.wall + 1) % active.points.length].map((i) => (
            <circle
              key={i}
              cx={active.points[i].x}
              cy={active.points[i].y}
              r={4.5 / scale}
              fill="#01826e"
              stroke="white"
              strokeWidth={1.8 / scale}
            />
          ))}
        </g>
      )}
      {active && sel.wall == null && !sel.item && !sel.opening && (
        <g>
          <polygon
            points={asString(active.points)}
            stroke="#00957c"
            strokeWidth=".065"
            fill="none"
            pointerEvents="none"
          />
          {active.points.map((p, i) => (
            <g key={i} data-room={active.id} data-point={i}>
              <circle
                cx={p.x}
                cy={p.y}
                r={Math.max(0.07, 5.6 / scale)}
                fill="white"
                stroke="#068874"
                strokeWidth={2 / scale}
              />
              <circle cx={p.x} cy={p.y} r={Math.max(0.15, 11 / scale)} fill="transparent" />
            </g>
          ))}
        </g>
      )}
    </>
  )
})
