import { captureLabel, nativeCameraRoom, nativeCapture } from './native.js'
import { useEffect, useLayoutEffect, useState, useRef, useMemo } from 'react'
import {
  MousePointer2,
  Hand,
  DoorOpen,
  PanelsTopLeft,
  Sofa,
  Ruler,
  MapPinPlus,
  Scan,
  Plus,
  Minus,
  Maximize,
  SlidersHorizontal,
  SwatchBook,
  Layers,
  Check,
  SquarePlus,
  ScanLine,
  Pentagon,
  X,
  Magnet,
  Pencil,
} from 'lucide-react'
import { Drawing, defaults, floorBounds, LineMeasure, asString } from './Drawing.jsx'
import { Icon, Menu, Choice, Modal } from './ui.jsx'
import {
  inside,
  bounds,
  factor,
  pt,
  dist,
  mix,
  clamp,
  uid,
  clockwise,
  validPoly,
  overlaps,
  move,
  lengthText,
} from './geometry.js'
import { adjustLabel, replace, roomError, nearestWall, placeOpening, dragRoom } from './operations.js'
import { furniture, item } from './model.js'
import { wallGroup, moveWall, wallLine, wallOffset, snapToWall } from './walls.js'
import './walls.css'

const options = {
  dimensions: 'Wall dimensions',
  labels: 'Room labels',
  furniture: 'Furniture',
  notes: 'Note pins',
  grid: 'Dot grid',
  underlay: 'Plan image',
  below: 'Floor below',
}
const hints = {
  wall: 'Click each corner. Select the first point to finish.',
  door: 'Choose a wall to add a door.',
  window: 'Choose a wall to add a window.',
  passage: 'Choose a wall for an open passage.',
  measure: 'Mark two points to measure.',
  note: 'Choose a location in a room.',
  hand: 'Drag the plan to pan.',
  stairs: 'Place the centre of the stair flight inside a room.',
}
const tools = [
  ['select', MousePointer2, 'Select (V)'],
  ['hand', Hand, 'Pan (H)'],
  ['room', SquarePlus, 'Add room (R)'],
  ['wall', Pentagon, 'Draw walls (W)'],
  ['door', DoorOpen, 'Place door (D)'],
  ['window', PanelsTopLeft, 'Place window'],
  ['objects', Sofa, 'Add furniture (F)'],
  ['measure', Ruler, 'Measure (M)'],
  ['note', MapPinPlus, 'Pin field note (N)'],
]
const chosen = (target) => target.closest?.('[data-room]')?.dataset.room
function MiniPlan({ floor, sel, vb, pan }) {
  const b = useMemo(() => floorBounds(floor), [floor])
  const gap = Math.max(b.w, b.d) * 0.07
  const recenter = (e) => {
    const matrix = e.currentTarget.getScreenCTM()
    if (!matrix) return
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    pan(clamp(p.x, b.x, b.r), clamp(p.y, b.y, b.b))
  }
  return (
    <svg
      className="sf-miniplan sf-float"
      viewBox={[b.x - gap, b.y - gap, b.w + 2 * gap, b.d + 2 * gap].join(' ')}
      role="group"
      aria-label="Floor overview. Drag to pan, or use the arrow keys."
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        recenter(e)
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) recenter(e)
      }}
      onKeyDown={(e) => {
        const direction = {
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
        }[e.key]
        if (direction) {
          e.preventDefault()
          pan(
            clamp(vb[0] + vb[2] * (0.5 + 0.2 * direction[0]), b.x, b.r),
            clamp(vb[1] + vb[3] * (0.5 + 0.2 * direction[1]), b.y, b.b),
          )
        }
      }}
    >
      {floor.rooms.map((r) => (
        <polygon
          key={r.id}
          points={asString(r.points)}
          stroke="#7b8b8b"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
          fill={r.id === sel.room ? '#6fc5ae' : r.color}
        />
      ))}
      <rect
        x={vb[0]}
        y={vb[1]}
        width={vb[2]}
        height={vb[3]}
        fill="#02796314"
        stroke="#027963"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
export default function Plan({
  project,
  floor,
  units,
  modify,
  sel,
  select,
  open,
  toast,
  addRoom,
  editNote,
  fitKey,
  visible,
  requestTool,
}) {
  const below = project.floors[project.floors.indexOf(floor) - 1]
  const [tool, setTool] = useState('select'),
    [menu, setMenu] = useState(''),
    [prefs, setPrefs] = useState(() => {
      let style = 'finishes'
      try {
        style = localStorage.getItem('sf-plan-style') || style
      } catch {}
      return { ...defaults, style, underlay: !floor.underlay?.hidden }
    })
  const changeStyle = (style) => {
    setPrefs({ ...prefs, style })
    try {
      localStorage.setItem('sf-plan-style', style)
    } catch {}
    setMenu('')
  }
  useLayoutEffect(() => {
    setPrefs((previous) => ({ ...previous, underlay: !floor.underlay?.hidden }))
  }, [floor.id, floor.underlay?.hidden])
  const [draft, setDraft] = useState([]),
    [hover, setHover] = useState(null),
    [ghost, setGhost] = useState(null)
  const [snap, setSnap] = useState(true),
    [focus, setFocus] = useState(null),
    [size, setSize] = useState({ w: 960, h: 700 })
  const ref = useRef(),
    drag = useRef(),
    pointers = useRef(new Map()),
    space = useRef(false),
    pinch = useRef(),
    frame = useRef()
  const b = useMemo(
    () =>
      prefs.below && below?.rooms.length
        ? floorBounds({ ...floor, rooms: [...floor.rooms, ...below.rooms] })
        : floorBounds(floor),
    [floor, below, prefs.below],
  )
  const compact = size.w < 620
  const short = size.h < 490
  const inset = compact
    ? Math.min(108, Math.max(96, size.w * 0.2))
    : Math.min(186, Math.max(116, size.w * 0.15))
  const availH = Math.max(64, size.h - (short ? 198 : compact ? 218 : 231))
  const fit = Math.max(0.1, Math.min((size.w - inset) / b.w, availH / b.d, 175))
  const defaultView = { x: b.x + b.w / 2, y: b.y + b.d / 2 - (short ? 1 : 12) / fit, z: fit }
  const cam = focus || defaultView,
    z = cam.z
  const vb = [cam.x - size.w / (2 * z), cam.y - size.h / (2 * z), size.w / z, size.h / z]
  const scene = ghost?.rooms ? { ...floor, rooms: ghost.rooms } : floor
  const selection = ghost?.selection ?? sel
  const selectedWall = useMemo(
    () => (sel.wall == null ? null : wallGroup(floor.rooms, sel.room, sel.wall)),
    [floor.rooms, sel.room, sel.wall],
  )
  const wall = ghost?.wall ?? selectedWall
  const guide = ghost?.guide ?? hover?.guide
  function cancelDrag() {
    cancelAnimationFrame(frame.current)
    drag.current = null
    setGhost(null)
  }
  const choose = (t) => {
    cancelDrag()
    setTool(t)
    setMenu('')
    setDraft([])
    setHover(null)
    if (t !== 'select') select({})
  }
  useLayoutEffect(() => {
    const r = new ResizeObserver(([e]) => {
      if (e.contentRect.width) setSize({ w: e.contentRect.width, h: e.contentRect.height })
    })
    r.observe(ref.current)
    return () => {
      r.disconnect()
      cancelAnimationFrame(frame.current)
    }
  }, [])
  useEffect(() => {
    setFocus(null)
    choose('select')
  }, [fitKey])
  useEffect(() => {
    if (!requestTool) return
    if (requestTool.type !== 'focus') return choose(requestTool.type)
    const room = floor.rooms.find((r) => r.id === requestTool.id)
    if (!room) return
    choose('select')
    const box = bounds(room.points)
    const { width, height } = ref.current.getBoundingClientRect()
    const zoom = Math.min(Math.max(80, width - 112) / box.w, Math.max(80, height - 200) / box.d, 300)
    setFocus({ x: box.x + box.w / 2, y: box.y + box.d / 2 - (width < 620 ? 26 : 5) / zoom, z: zoom })
  }, [requestTool])
  const pos = (x, y) => {
    const a = ref.current.getBoundingClientRect()
    return pt((x - a.left) / z + vb[0], (y - a.top) / z + vb[1])
  }
  const point = (e) => pos(e.clientX, e.clientY)
  const snapped = (p, editing) =>
    snap ? snapToWall(p, floor.rooms, draft, Math.min(0.25, 8 / z), editing) : { point: p }
  function zoom(k, p = cam, base = cam) {
    const zz = clamp(base.z * k, Math.min(fit * 0.35, 2), Math.max(420, fit * 3))
    setFocus({ ...mix(p, base, base.z / zz), z: zz })
  }
  useEffect(() => {
    const el = ref.current
    const wheel = (e) => {
      if (e.target.closest('.sf-menu')) return
      e.preventDefault()
      zoom(Math.exp(-clamp(e.deltaY, -150, 150) * 0.002), point(e))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  function finish() {
    if (!validPoly(draft)) return toast('Use at least three corners and keep walls from crossing.')
    if (floor.rooms.some((r) => overlaps(r.points, draft)))
      return toast('The new room overlaps an existing room.')
    addRoom(clockwise(draft))
    choose('select')
  }
  const action = (t) => {
    if (t === 'room') {
      choose('select')
      addRoom()
    } else if (t === 'objects') setMenu(t)
    else choose(tool === t ? 'select' : t)
  }
  useEffect(() => {
    const down = (e) => {
      if (
        !visible ||
        e.target.matches('input,textarea,select') ||
        document.querySelector('dialog[open]') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return
      if (e.key === 'Escape') {
        choose('select')
        select({})
      }
      if (e.key === ' ') {
        space.current = true
        if (e.target.tagName !== 'BUTTON') e.preventDefault()
      }
      if (e.key === 'Enter' && tool === 'wall' && draft.length >= 3 && !e.target.closest('button'))
        finish()
      if (e.key === 'Backspace' && draft.length) {
        e.preventDefault()
        setDraft(draft.slice(0, -1))
      }
      const t = {
        h: 'hand',
        w: 'wall',
        d: 'door',
        v: 'select',
        r: 'room',
        f: 'objects',
        m: 'measure',
        n: 'note',
      }[e.key.toLowerCase()]
      if (t && !e.repeat) action(t)
      if (e.key === '0') setFocus(null)
      if (e.key === '+' || e.key === '=') zoom(1.25)
      if (e.key === '-') zoom(0.8)
    }
    const up = (e) => {
      if (e.key === ' ' || e.type === 'blur') space.current = false
    }
    window.addEventListener('blur', up)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', up)
    }
  })
  function place(p, target) {
    const rooms = floor.rooms,
      r =
        rooms.find((r) => r.id === chosen(target) && inside(p, r.points)) ||
        rooms.find((r) => inside(p, r.points))
    const v = snapped(p).point
    if (tool === 'wall') {
      if (draft.length > 2 && dist(p, draft[0]) < Math.max(0.09, 14 / z)) return finish()
      if (draft.length >= 200) return toast('Close this room before adding more than 200 walls.')
      if (draft.length && dist(v, draft.at(-1)) < 0.1) return
      setDraft([...draft, v])
      return
    }
    if (tool === 'measure') {
      if (floor.dimensions.length >= 500) return toast('This floor already has 500 measurements.')
      if (!draft.length) {
        setDraft([v])
        return
      }
      if (dist(draft[0], v) < 0.01) return
      const dim = { a: draft[0], b: v, id: uid() }
      modify({ ...floor, dimensions: [...floor.dimensions, dim] })
      choose('select')
      select({ dim: dim.id })
      return
    }
    if (['window', 'door', 'passage'].includes(tool)) {
      const wall = nearestWall(p, rooms)
      if (!wall || wall.distance > Math.max(0.25, 20 / z))
        return toast('Choose a wall near the opening.')
      if (wall.r.openings.length >= 300) return toast('This room already has 300 openings.')
      const o = placeOpening(wall, tool)
      const next = { ...wall.r, openings: [...wall.r.openings, o] }
      const err = roomError(next, rooms)
      if (err) return toast('This opening needs more clear wall space.')
      modify({ ...floor, rooms: replace(rooms, next) })
      choose('select')
      select({ room: next.id, opening: o.id })
      return
    }
    if (!r) return toast('Choose a point inside a room.')
    if (tool === 'note') {
      editNote(r, p)
      choose('select')
      return
    }
    if (Object.hasOwn(furniture, tool)) {
      if (r.items.length >= 500) return toast('This room already has 500 items.')
      const a = item(tool, p.x, p.y)
      const items = tool === 'rug' ? [a, ...r.items] : [...r.items, a]
      modify({ ...floor, rooms: replace(rooms, { ...r, items }) })
      choose('select')
      select({ room: r.id, item: a.id }, tool === 'stairs')
      setPrefs({ ...prefs, furniture: true })
    }
  }
  function start(e) {
    if (e.button === 2) return
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, pt(e.clientX, e.clientY))
    if (pointers.current.size > 1) {
      cancelDrag()
      const [a, b] = pointers.current.values(),
        m = mix(a, b, 0.5)
      pinch.current = { base: cam, len: dist(a, b), m, p: pos(m.x, m.y) }
      return
    }
    const p = point(e),
      target = e.target,
      room = chosen(target),
      r = floor.rooms.find((r) => r.id === room)
    const get = (key) => target.closest('[data-' + key + ']')?.dataset[key]
    const sub = get('item'),
      op = get('opening'),
      note = get('note'),
      dim = get('dim'),
      vertex = get('point'),
      edge = get('wall')
    const kind =
      e.button === 1 || space.current || tool === 'hand'
        ? 'pan'
        : tool !== 'select'
          ? 'place'
          : dim
            ? 'dimension'
            : !r
              ? 'pan'
              : vertex != null
                ? 'point'
                : note
                  ? 'note'
                  : sub
                    ? 'item'
                    : op
                      ? 'opening'
                      : edge != null
                        ? 'partition'
                        : get('label') && sel.room === room
                          ? 'label'
                          : 'room'
    const selection = dim
      ? { dim }
      : kind === 'partition'
        ? { room, wall: +edge }
        : r
          ? { room, item: sub, opening: op }
          : {}
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      p,
      r,
      selection,
      wall: kind === 'partition' ? wallGroup(floor.rooms, room, +edge) : null,
      vertex,
      kind,
      note,
      target,
      cam,
      canDrag: kind !== 'room' || sel.room === room,
    }
  }
  function motion(e) {
    const all = pointers.current
    if (all.has(e.pointerId)) all.set(e.pointerId, pt(e.clientX, e.clientY))
    if (all.size > 1 && pinch.current) {
      const [a, b] = all.values(),
        m = mix(a, b, 0.5),
        g = pinch.current,
        zz = clamp((g.base.z * dist(a, b)) / (g.len || 1), fit * 0.35, 600)
      const c = mix(g.p, g.base, g.base.z / zz)
      return setFocus({ x: c.x - (m.x - g.m.x) / zz, y: c.y - (m.y - g.m.y) / zz, z: zz })
    }
    const g = drag.current,
      p = point(e)
    if (!g) {
      if (tool === 'wall' || tool === 'measure') setHover(snapped(p))
      return
    }
    if (g.id !== e.pointerId) return
    const { r, selection: s } = g,
      xd = e.clientX - g.x,
      yd = e.clientY - g.y
    if (!g.moved && Math.hypot(xd, yd) < 4) return
    g.moved = true
    const dx = xd / g.cam.z,
      dy = yd / g.cam.z
    if (g.kind === 'pan' || !g.canDrag || g.kind === 'place' || g.kind === 'dimension') {
      setFocus({ x: g.cam.x - dx, y: g.cam.y - dy, z: g.cam.z })
      return
    }
    if (g.kind === 'partition') {
      const { offset, guide } = wallOffset(
        g.wall,
        pt(dx, dy),
        snap && !e.altKey ? Math.min(0.25, 9 / z) : 0,
      )
      if (g.offset === offset) return
      g.offset = offset
      g.preview = null
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        g.preview = moveWall(g.wall, offset)
        setGhost({ ...g.preview, wall: g.wall, selection: g.selection, offset, guide })
      })
      return
    }
    let next, guide
    const shift = (a) => ({ ...a, x: a.x + dx, y: a.y + dy })
    if (g.kind === 'room')
      next = snap ? dragRoom(r, floor.rooms, dx, dy, Math.min(0.25, 9 / z)) : move(r, dx, dy)
    if (g.kind === 'point') {
      const hit = snapped(p, { r, vertex: +g.vertex })
      guide = hit.guide
      next = adjustLabel({ ...r, points: r.points.map((a, i) => (i === +g.vertex ? hit.point : a)) })
    }
    if (g.kind === 'item') next = { ...r, items: r.items.map((a) => (a.id === s.item ? shift(a) : a)) }
    if (g.kind === 'note') next = { ...r, notes: r.notes.map((n) => (n.id === g.note ? shift(n) : n)) }
    if (g.kind === 'label' && inside(p, r.points)) next = { ...r, label: p }
    if (g.kind === 'opening')
      next = {
        ...r,
        openings: r.openings.map((o) =>
          o.id === s.opening ? placeOpening(nearestWall(p, [r]), o.type, o) : o,
        ),
      }
    if (next) {
      g.next = next
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() =>
        setGhost({ rooms: replace(floor.rooms, next), guide }),
      )
    }
  }
  function end(e) {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    const g = drag.current
    if (!g || g.id !== e.pointerId) return
    cancelDrag()
    if (e.type === 'pointercancel') return
    if (g.wall && g.moved) {
      if (g.wall.rooms !== floor.rooms) return
      const result = g.preview ?? moveWall(g.wall, g.offset)
      if (result.error) return toast(result.error)
      if (result.rooms !== floor.rooms) {
        setFocus(g.cam)
        modify({ ...floor, rooms: result.rooms })
      }
      select(g.selection)
    } else if (g.next) {
      const err = roomError(g.next, floor.rooms)
      if (err) return toast(err)
      setFocus(g.cam)
      modify({ ...floor, rooms: replace(floor.rooms, g.next) })
      select(g.selection)
    } else if (!g.moved) {
      if (g.kind === 'place') place(g.p, g.target)
      else if (g.kind === 'note')
        editNote(
          g.r,
          g.r.notes.find((n) => n.id === g.note),
        )
      else if (tool === 'select') {
        const stairs =
          g.kind === 'item' && g.r.items.some((a) => a.id === g.selection.item && a.type === 'stairs')
        select(g.selection, stairs)
      }
    }
  }
  const m = cam.z / fit,
    hint =
      hints[tool] ||
      (furniture[tool] ? 'Place ' + furniture[tool][0].toLowerCase() + ' in a room.' : '')
  const grid = z * 2 ** Math.round(Math.log2(24 / z))
  const desired = (108 * factor(units)) / z
  const power = 10 ** Math.floor(Math.log10(desired))
  const ruler = power * (desired / power >= 5 ? 5 : desired / power >= 2 ? 2 : 1)
  return (
    <section
      className="sf-plan"
      ref={ref}
      style={
        prefs.grid
          ? {
              backgroundSize: grid + 'px ' + grid + 'px',
              backgroundPosition: -vb[0] * z - grid / 2 + 'px ' + (-vb[1] * z - grid / 2) + 'px',
            }
          : { backgroundImage: 'none' }
      }
    >
      <svg
        aria-label="Interactive floor plan"
        className={'sf-board ' + (tool === 'hand' ? 'pan' : tool === 'select' ? 'select' : 'placing')}
        viewBox={vb.join(' ')}
        onPointerDown={start}
        onPointerMove={motion}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <Drawing
          floor={scene}
          unit={units}
          scale={z}
          prefs={prefs}
          sel={selection}
          interactive
          wall={wall}
        />
        {prefs.below && below && (
          <g
            pointerEvents="none"
            fill="none"
            stroke="#996024"
            strokeWidth={2 / z}
            strokeDasharray={6 / z + ' ' + 4 / z}
            opacity=".82"
            aria-label="Floor below"
          >
            {below.rooms.map((r) => (
              <polygon key={r.id} points={asString(r.points)} />
            ))}
            {below.rooms.flatMap((r) =>
              r.items
                .filter((a) => a.type === 'stairs' && a.stairRole !== 'down')
                .map((a) => (
                  <g
                    key={a.id}
                    transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + a.angle + ')'}
                  >
                    <rect x={-a.w / 2} y={-a.d / 2} width={a.w} height={a.d} />
                    <path
                      strokeDasharray="none"
                      d={`M${-a.w * 0.35} 0H${a.w * 0.35}l${-a.w * 0.12} ${-a.d * 0.2}m0 ${a.d * 0.4}L${a.w * 0.35} 0`}
                    />
                  </g>
                )),
            )}
          </g>
        )}
        {guide && !ghost?.error && (
          <g pointerEvents="none" stroke="#0684c1" fill="white" strokeWidth={1.8 / z}>
            <polyline points={asString(guide)} fill="none" strokeDasharray={5 / z + ' ' + 4 / z} />
            {guide.map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={3.5 / z} />
            ))}
          </g>
        )}
        {ghost?.wall && (
          <g pointerEvents="none" strokeDasharray={6 / z + ' ' + 4 / z} strokeWidth={2 / z}>
            <polyline points={asString(wallLine(wall, 0))} stroke="#586b78" fill="none" />
            {ghost.error && (
              <polyline
                points={asString(wallLine(wall, ghost.offset))}
                stroke="#c43831"
                fill="none"
                strokeWidth={4 / z}
              />
            )}
          </g>
        )}
        {hover?.guide && (
          <circle
            pointerEvents="none"
            cx={hover.point.x}
            cy={hover.point.y}
            r={4 / z}
            fill="#0684c1"
            stroke="white"
            strokeWidth={1.5 / z}
          />
        )}
        {draft.length > 0 && (
          <g pointerEvents="none">
            <polyline
              points={asString(hover ? [...draft, hover.point] : draft)}
              stroke="#087e6b"
              fill="#087e6b22"
              strokeWidth={2 / z}
              strokeDasharray={6 / z + ' ' + 4 / z}
            />
            {draft.map((p, i) => (
              <circle
                key={i}
                cx={p.x}
                cy={p.y}
                r={(i ? 4 : 6) / z}
                fill="#087e6b"
                stroke="white"
                strokeWidth={2 / z}
              />
            ))}
            {hover && <LineMeasure a={draft.at(-1)} b={hover.point} unit={units} scale={z} />}
          </g>
        )}
      </svg>
      <div className="sf-tools sf-float">
        {tools.map(([t, I, title]) => (
          <Icon
            key={t}
            icon={I}
            size={19}
            title={title}
            aria-pressed={tool === t}
            active={tool === t || (t === 'objects' && !!furniture[tool])}
            onClick={() => action(t)}
          />
        ))}
      </div>
      {!floor.rooms.length && !hint && (
        <div className="sf-empty">
          <div className="sf-empty-art">
            <ScanLine size={37} />
          </div>
          <h2>Start your floor plan</h2>
          <p>
            {nativeCameraRoom
              ? 'Scan a room with your camera, trace a drawing or mark corners on the grid.'
              : 'Measure a room, import a scan, trace a drawing or mark corners on the grid.'}
          </p>
          {nativeCapture && (
            <button className="sf-primary" onClick={() => open('lidar')}>
              <Scan size={16} />
              {captureLabel}
            </button>
          )}
          <button className={nativeCapture ? 'sf-secondary' : 'sf-primary'} onClick={() => addRoom()}>
            <Plus size={17} />
            Add room
          </button>
          <button className="sf-secondary" onClick={() => open('capture')}>
            <Scan size={16} />
            Scan or trace plan
          </button>
          <button className="sf-link" onClick={() => choose('wall')}>
            Draw walls
          </button>
        </div>
      )}
      <div className="sf-layers sf-float">
        <Icon
          title="View options"
          icon={SlidersHorizontal}
          active={menu === 'layers'}
          onClick={() => setMenu(menu ? '' : 'layers')}
        />
        {menu === 'layers' && (
          <Menu close={() => setMenu('')} className="up">
            <small>Drawing style</small>
            {[
              ['finishes', 'Floor finishes'],
              ['zones', 'Room colours'],
              ['outline', 'White plan'],
            ].map(([key, title]) => (
              <Choice
                key={key}
                active={prefs.style === key}
                icon={SwatchBook}
                onClick={() => changeStyle(key)}
              >
                {title}
              </Choice>
            ))}
            <hr />
            {Object.keys(options)
              .filter((k) => k !== 'underlay' || floor.underlay)
              .filter((k) => k !== 'below' || below?.rooms.length)
              .map((k) => (
                <Choice
                  key={k}
                  onClick={() => {
                    setPrefs({ ...prefs, [k]: !prefs[k] })
                    if (k === 'below') setFocus(null)
                  }}
                >
                  {options[k]}
                  {prefs[k] && <Check size={16} />}
                </Choice>
              ))}
          </Menu>
        )}
        <Icon
          icon={Magnet}
          title={snap ? 'Disable snapping' : 'Enable snapping'}
          active={snap}
          onClick={() => setSnap(!snap)}
        />
        {below?.rooms.length > 0 && (
          <Icon
            icon={Layers}
            title={'Show floor below · ' + below.name}
            active={prefs.below}
            aria-pressed={!!prefs.below}
            onClick={() => {
              setPrefs({ ...prefs, below: !prefs.below })
              setFocus(null)
            }}
          />
        )}
      </div>
      <div className="sf-zoom sf-float">
        <Icon icon={Minus} title="Zoom out" onClick={() => zoom(0.8)} />
        <button title="Reset zoom" onClick={() => setFocus(null)}>
          {Math.round(m * 100)}%
        </button>
        <Icon icon={Plus} title="Zoom in" onClick={() => zoom(1.25)} />
        <Icon icon={Maximize} title="Fit plan (0)" onClick={() => setFocus(null)} />
      </div>
      {size.w > 620 && !short && floor.rooms.length > 0 && (
        <div className="sf-scale-rule" aria-label="Plan scale">
          <i style={{ width: (ruler * z) / factor(units) }} />
          {Number(ruler.toPrecision(3))} {units}
        </div>
      )}
      {m > 1.5 && size.w > 640 && !short && floor.rooms.length > 1 && (
        <MiniPlan floor={floor} sel={selection} vb={vb} pan={(x, y) => setFocus({ x, y, z })} />
      )}
      {ghost?.wall ? (
        <div className={'sf-guide sf-wall-readout' + (ghost.error ? ' invalid' : '')}>
          <b>
            {ghost.offset > 0 ? '+' : ''}
            {lengthText(ghost.offset, units)}
          </b>
          {ghost.error ||
            (guide ? 'Aligned' : wall.linked.size > 1 ? wall.linked.size + ' linked rooms' : 'Offset')}
        </div>
      ) : (
        wall &&
        tool === 'select' && (
          <div className="sf-guide sf-wall-mobile">
            Wall {wall.index + 1} · {lengthText(wall.length, units)}
            <button onClick={() => select(sel, true)}>
              <Pencil size={14} />
              Edit wall
            </button>
            <Icon title="Deselect wall" icon={X} size={16} onClick={() => select({})} />
          </div>
        )
      )}
      {hint && (
        <div className="sf-guide">
          {hint}
          {tool === 'wall' && draft.length > 0 && (
            <button onClick={() => setDraft(draft.slice(0, -1))}>Back</button>
          )}
          {tool === 'wall' && draft.length > 2 && <button onClick={finish}>Finish</button>}
          <Icon title="Cancel tool" icon={X} size={16} onClick={() => choose('select')} />
        </div>
      )}
      {menu === 'objects' && (
        <Modal title="Place furniture" close={() => setMenu('')}>
          <div className="sf-catalog">
            {Object.entries(furniture).map(([k, [name]]) => (
              <button key={k} onClick={() => choose(k)}>
                {name}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </section>
  )
}
