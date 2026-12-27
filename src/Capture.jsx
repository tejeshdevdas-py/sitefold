import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  ChevronRight,
  Crop,
  FileImage,
  Focus,
  Magnet,
  Minus,
  Pencil,
  Plus,
  Redo2,
  Ruler,
  RotateCw,
  ScanLine,
  Square,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import { area, areaText, center as roomCenter, clamp, dist, lengthText } from './geometry.js'
import {
  inMetres,
  makeSnapper,
  metresPerPixel,
  nextName,
  paperMap,
  rectangle,
  resamplePaper,
  roomError,
  scaleError,
} from './photoGeometry.js'
import { recognizePlan } from './recognition.js'
import RecognitionReview, { createReview } from './RecognitionReview.jsx'
import './capture.css'

const MAX_DIMENSION = 1920
const CANVAS_ERROR = 'Could not read the image. Try a smaller JPEG or PNG.'
const fit = { zoom: 1, cx: 0.5, cy: 0.5 }

function canvas(width, height) {
  const surface = document.createElement('canvas')
  surface.width = Math.round(width)
  surface.height = Math.round(height)
  return surface.getContext('2d')
}

function imageData(context) {
  const { canvas: c } = context
  for (const quality of [0.89, 0.72, 0.55]) {
    const src = c.toDataURL('image/jpeg', quality)
    if (src.startsWith('data:image/jpeg;base64,') && src.length < 6000000) {
      return { src, w: c.width, h: c.height }
    }
  }
  throw new Error(CANVAS_ERROR)
}

async function readPlan(file) {
  if (!/^image\/(png|jpe?g|webp|avif|heic|heif)$/i.test(file.type)) {
    throw new Error('Choose a photo or screenshot of a plan as a JPEG, PNG or WebP.')
  }
  if (file.size > 40 * 1024 * 1024) throw new Error('Choose an image under 40 MB.')
  const image = new Image()
  const url = URL.createObjectURL(file)
  try {
    image.src = url
    await image.decode()
    const scale = Math.min(1, MAX_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight))
    const ctx = canvas(image.naturalWidth * scale, image.naturalHeight * scale)
    if (Math.min(ctx.canvas.width, ctx.canvas.height) < 32) throw new Error(CANVAS_ERROR)
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height)
    return imageData(ctx)
  } catch {
    throw new Error(CANVAS_ERROR)
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function reframe(image, matrix, ratio) {
  const source = new Image()
  source.src = image.src
  await source.decode()
  if (!matrix) {
    const to = canvas(image.h, image.w)
    to.translate(image.h, 0)
    to.rotate(Math.PI / 2)
    to.drawImage(source, 0, 0)
    return imageData(to)
  }
  const from = canvas(image.w, image.h)
  from.drawImage(source, 0, 0)
  const size = Math.max(image.w, image.h)
  const to = canvas(size * Math.min(1, ratio), size * Math.min(1, 1 / ratio))
  const output = to.createImageData(to.canvas.width, to.canvas.height)
  resamplePaper(from.getImageData(0, 0, image.w, image.h), output, matrix)
  to.putImageData(output, 0, 0)
  return imageData(to)
}

function practice(units) {
  const c = canvas(1280, 840)
  c.fillStyle = '#fffefa'
  c.fillRect(0, 0, 1280, 840)
  c.strokeStyle = '#e6e9e9'
  for (let x = 0; x <= 1280; x += 40) {
    for (let y = 0; y <= 840; y += 40) c.strokeRect(x, y, 40, 40)
  }
  c.strokeStyle = c.fillStyle = '#39434b'
  c.textAlign = 'center'
  c.lineWidth = 12
  c.strokeRect(140, 110, 1000, 600)
  c.fillRect(734, 110, 12, 600)
  c.save()
  c.textAlign = 'left'
  c.font = '500 26px sans-serif'
  c.fillStyle = '#63727a'
  c.fillText('Living', 180, 177)
  c.fillText('Studio', 780, 177)
  c.restore()
  c.fillStyle = '#fffefa'
  for (const x of [300, 815]) {
    c.fillRect(x, 101, 200, 18)
    c.lineWidth = 3
    c.strokeRect(x, 104, 200, 12)
  }
  c.fillRect(730, 510, 20, 100)
  c.fillRect(230, 701, 100, 18)
  c.beginPath()
  c.moveTo(740, 610)
  c.arc(740, 610, 100, 0, -Math.PI / 2, true)
  c.moveTo(230, 710)
  c.arc(230, 710, 100, -Math.PI / 2, 0)
  c.stroke()
  c.strokeStyle = c.fillStyle = '#167665'
  c.beginPath()
  for (const x of [140, 1140]) {
    c.moveTo(x, 730)
    c.lineTo(x, 808)
  }
  c.moveTo(140, 775)
  c.lineTo(1140, 775)
  c.stroke()
  for (const x of [140, 1140]) {
    c.beginPath()
    c.arc(x, 775, 10, 0, 2 * Math.PI)
    c.fill()
  }
  c.fillStyle = '#fffefa'
  c.fillRect(551, 740, 178, 70)
  c.fillStyle = '#167665'
  c.font = 'bold 39px sans-serif'
  c.fillText(units === 'ft' ? '32.81 ft' : '10 m', 640, 790)
  return { ...imageData(c), sample: true }
}

function IconButton({ label, children, ...rest }) {
  return (
    <button type="button" className="sf-cap-icon" aria-label={label} title={label} {...rest}>
      {children}
    </button>
  )
}

function stopStream(stream) {
  stream?.getTracks().forEach((track) => track.stop())
}

function CameraPreview({ onPhoto, onCancel }) {
  const video = useRef(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const element = video.current
    function release() {
      active = false
      stopStream(element.srcObject)
      element.srcObject = null
    }
    // The browser may grant permission after the preview has been dismissed.
    async function connect() {
      if (!active) return
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1440 } },
          audio: false,
        })
        if (!active) {
          stopStream(stream)
          return
        }
        element.srcObject = stream
        await element.play()
      } catch {
        if (active) {
          setError('Camera unavailable. Check your camera permission or choose an image instead.')
          release()
        }
      }
    }
    queueMicrotask(connect)
    window.addEventListener('pagehide', release)
    return () => {
      window.removeEventListener('pagehide', release)
      release()
    }
  }, [])

  function shoot() {
    const v = video.current
    if (!v.videoWidth || !v.videoHeight) {
      setReady(false)
      setError('The camera stopped. Close the preview and try again.')
      return
    }
    const s = Math.min(1, MAX_DIMENSION / Math.max(v.videoWidth, v.videoHeight))
    try {
      const ctx = canvas(v.videoWidth * s, v.videoHeight * s)
      ctx.drawImage(v, 0, 0, ctx.canvas.width, ctx.canvas.height)
      onPhoto(imageData(ctx))
    } catch {
      setError(CANVAS_ERROR)
    }
  }

  return (
    <div className="sf-cap-camera">
      <video
        ref={video}
        aria-label="Camera preview"
        muted
        playsInline
        onPlaying={() => setReady(true)}
      />
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <p>
          {ready ? 'Keep the sheet flat and all four corners visible.' : 'Waiting for camera access…'}
        </p>
      )}
      <div className="sf-cap-buttons">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="sf-cap-primary" disabled={!ready} onClick={shoot}>
          <Camera /> Capture photo
        </button>
      </div>
    </div>
  )
}

const coord = (p) => p.x + ',' + p.y
const center = (points) =>
  points.reduce(
    (o, p) => ({
      x: o.x + p.x / points.length,
      y: o.y + p.y / points.length,
    }),
    { x: 0, y: 0 },
  )

// Completed room geometry stays unchanged while the cursor moves.
const FinishedRoom = memo(function FinishedRoom({ room, index, left, top, ratio }) {
  const label = useMemo(() => roomCenter(room.points), [room])
  const coords = useMemo(() => room.points.map(coord).join(' '), [room])
  return (
    <g transform={'translate(' + left + ' ' + top + ') scale(' + ratio + ')'}>
      <polygon
        points={coords}
        fill="#0b95662b"
        stroke="#087c68"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
      {room.points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={3.5 / ratio} fill="#087c68" />
      ))}
      <g transform={'translate(' + coord(label) + ') scale(' + 1 / ratio + ')'}>
        <circle r={12} fill="#087c68" stroke="#fff" strokeWidth="1.5" />
        <text y={4} fontSize={12} fill="white" textAnchor="middle">
          {index + 1}
        </text>
      </g>
    </g>
  )
})

function TraceBoard({
  image,
  mode,
  points = [],
  setPoints,
  rooms = [],
  scale,
  units,
  onFinish,
  snap,
  toggleSnap,
  undo,
  redo,
  canRedo,
  rectangular,
  toggleRectangle,
  onInspect,
  children,
}) {
  const [size, setSize] = useState({ w: 1, h: 1 })
  const [view, setView] = useState(fit)
  const [hover, setHover] = useState(null)
  const [panning, setPanning] = useState(false)
  const board = useRef(null)
  const pointers = useRef(new Map())
  const gesture = useRef(null)
  const snapAt = useMemo(() => makeSnapper(rooms), [rooms])
  const { w, h } = size
  const fitScale = Math.max(0.001, Math.min((w - 36) / image.w, (h - 36) / image.h))
  const ratio = fitScale * view.zoom
  const pan = { x: w / 2 - view.cx * ratio * image.w, y: h / 2 - view.cy * ratio * image.h }
  const screen = (p) => ({ x: pan.x + p.x * ratio, y: pan.y + p.y * ratio })
  const pixel = (p) => ({ x: (p.x - pan.x) / ratio, y: (p.y - pan.y) / ratio })
  const local = (event) => {
    const r = board.current.getBoundingClientRect()
    return { x: event.clientX - r.left, y: event.clientY - r.top }
  }

  useLayoutEffect(() => {
    const resize = new ResizeObserver(([entry]) => {
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height })
      setHover(null)
    })
    resize.observe(board.current)
    return () => resize.disconnect()
  }, [])

  function zoomTo(zoom, pivot = { x: w / 2, y: h / 2 }, origin = pixel(pivot)) {
    zoom = clamp(zoom, 1, 24)
    const axis = (value, offset, viewport, length) => {
      const room = Math.max(0, (1 - (viewport - 36) / (fitScale * zoom * length)) / 2)
      return clamp(
        (value - (offset - viewport / 2) / (fitScale * zoom)) / length,
        0.5 - room,
        0.5 + room,
      )
    }
    setView({ zoom, cx: axis(origin.x, pivot.x, w, image.w), cy: axis(origin.y, pivot.y, h, image.h) })
    setHover(null)
  }

  useEffect(() => {
    const svg = board.current
    const wheel = (event) => {
      event.preventDefault()
      zoomTo(view.zoom * Math.exp(-event.deltaY * 0.0025), local(event))
    }
    svg.addEventListener('wheel', wheel, { passive: false })
    return () => svg.removeEventListener('wheel', wheel)
  }, [view, w, h, image])

  function at(pos, event, index) {
    const p = pixel(pos)
    p.x = clamp(p.x, 0, image.w)
    p.y = clamp(p.y, 0, image.h)
    if (mode !== 'trace' || !snap || event.shiftKey) return p
    const radius = (event.pointerType === 'touch' ? 15 : 10) / ratio
    const draft = index >= 0 ? points.filter((_, i) => i !== index) : points
    return snapAt(p, draft, radius)
  }

  function place(pos, event) {
    const p = pixel(pos)
    if (p.x < 0 || p.y < 0 || p.x > image.w || p.y > image.h) return
    if (mode === 'review') return onInspect({ x: p.x * scale, y: p.y * scale })
    if (mode === 'paper') return
    if (mode === 'scale' && points.length === 2) {
      // Only a deliberate handle drag can change a completed calibration.
      return
    }
    const next = at(pos, event)
    if (points.length && dist(next, points.at(-1)) * ratio < 2) return
    if (mode === 'trace' && rectangular && points.length === 1) {
      setPoints(rectangle(points[0], next))
      toggleRectangle()
    } else {
      setPoints([...points, next])
    }
  }

  function down(event) {
    if (event.button !== 0 || pointers.current.size >= 2) return
    const pos = local(event)
    board.current.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, pos)
    setHover(null)
    if (pointers.current.size === 2) {
      const pair = [...pointers.current.values()]
      gesture.current = {
        pinch: Math.max(1, dist(...pair)),
        zoom: view.zoom,
        origin: pixel(center(pair)),
      }
      return
    }
    const radius = event.pointerType === 'touch' ? 20 : 12
    let index = -1,
      closest = radius
    for (let i = 0; i < points.length; i++) {
      const d = dist(pos, screen(points[i]))
      if (d < closest) {
        index = i
        closest = d
      }
    }
    gesture.current = { pos, index, origin: pixel(pos), initial: points, drag: false }
  }

  function move(event) {
    const pos = local(event)
    const hand = gesture.current
    if (!pointers.current.has(event.pointerId) || !hand) {
      if (!hand && event.pointerType !== 'touch' && mode !== 'paper' && mode !== 'review') {
        setHover({ ...at(pos, event), cursor: true })
      }
      return
    }
    pointers.current.set(event.pointerId, pos)
    if (hand.pinch) {
      const pair = [...pointers.current.values()]
      if (pair.length === 2) zoomTo((hand.zoom * dist(...pair)) / hand.pinch, center(pair), hand.origin)
      return
    }
    if (!hand.drag && dist(pos, hand.pos) < 4) return
    hand.drag = true
    if (hand.index >= 0) {
      const handle = screen(hand.initial[hand.index])
      const next = at(
        { x: handle.x + pos.x - hand.pos.x, y: handle.y + pos.y - hand.pos.y },
        event,
        hand.index,
      )
      setPoints(hand.initial.map((p, i) => (i === hand.index ? next : p)))
      setHover({ ...next, dragging: true })
    } else {
      setPanning(true)
      zoomTo(view.zoom, pos, hand.origin)
    }
  }

  function up(event) {
    if (!pointers.current.delete(event.pointerId)) return
    const hand = gesture.current
    if (hand && !hand.pinch && !hand.drag && event.type === 'pointerup') {
      if (hand.index === -1) place(hand.pos, event)
      else if (hand.index === 0 && mode === 'trace' && points.length >= 3) onFinish()
    }
    if (!pointers.current.size) {
      setPanning(false)
      gesture.current = null
      setHover(null)
    }
  }

  const anchors = points.map(screen)
  const guide = hover && screen(hover)
  function boardKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const active = event.target.dataset?.anchor
    const anchor = active === undefined ? -1 : Number(active)
    const here = anchor >= 0 ? points[anchor] : hover || pixel({ x: w / 2, y: h / 2 })
    const amount = event.shiftKey ? 10 : 1
    const delta = {
      ArrowLeft: [-amount, 0],
      ArrowRight: [amount, 0],
      ArrowUp: [0, -amount],
      ArrowDown: [0, amount],
    }[event.key]
    if (delta) {
      const next = { x: clamp(here.x + delta[0], 0, image.w), y: clamp(here.y + delta[1], 0, image.h) }
      const pos = screen(next)
      if (pos.x < 8 || pos.y < 8 || pos.x > w - 8 || pos.y > h - 8)
        zoomTo(view.zoom, { x: w / 2, y: h / 2 }, next)
      if (anchor >= 0) setPoints(points.map((p, i) => (i === anchor ? next : p)))
      setHover({ ...next, cursor: anchor < 0, dragging: anchor >= 0 })
    } else if (event.key === 'Enter' && anchor < 0) {
      place(screen(here), event)
    } else if (event.key === 'Home') setView(fit)
    else if (event.key === '+' || event.key === '=') zoomTo(view.zoom * 1.4)
    else if (event.key === '-') zoomTo(view.zoom / 1.4)
    else return
    event.preventDefault()
  }
  const formatLength = (length) => lengthText(length * scale, units)
  const segments = mode === 'trace' ? points.slice(1).map((b, i) => [points[i], b]) : []
  if (mode === 'trace' && points.length >= 3 && !hover?.cursor)
    segments.push([points.at(-1), points[0]])
  if (mode === 'trace' && points.length && hover?.cursor && !rectangular)
    segments.push([points.at(-1), hover])
  return (
    <div className="sf-cap-board">
      <svg
        ref={board}
        className="sf-cap-plan"
        aria-label="Plan image"
        data-panning={panning}
        tabIndex={mode === 'paper' ? -1 : 0}
        onKeyDown={boardKey}
        aria-describedby={mode === 'review' ? undefined : 'sf-cap-keys'}
        onBlur={() => {
          if (!gesture.current) setHover(null)
        }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => {
          if (!gesture.current) setHover(null)
        }}
      >
        <image href={image.src} x={pan.x} y={pan.y} width={image.w * ratio} height={image.h * ratio} />
        {children?.({ left: pan.x, top: pan.y, ratio })}
        {rooms.map((room, i) => (
          <FinishedRoom key={i} room={room} index={i} left={pan.x} top={pan.y} ratio={ratio} />
        ))}
        {mode === 'paper' && (
          <path
            d={'M0,0 H' + w + ' V' + h + ' H0 Z M' + anchors.map(coord).join(' L') + 'Z'}
            fillRule="evenodd"
            fill="#15252470"
          />
        )}
        {anchors.length > 2 && (
          <polygon
            points={anchors.map(coord).join(' ')}
            fill={mode === 'paper' ? 'none' : '#0b886629'}
            stroke="#087c68"
            strokeWidth={2}
            strokeDasharray="5 4"
          />
        )}
        <polyline points={anchors.map(coord).join(' ')} fill="none" stroke="#ffffff" strokeWidth="5" />
        <polyline
          points={anchors.map(coord).join(' ')}
          fill="none"
          stroke="#087c68"
          strokeWidth="2.6"
        />
        {rectangular && guide && hover.cursor && anchors.length === 1 && (
          <polygon
            points={rectangle(anchors[0], guide).map(coord).join(' ')}
            fill="#0b886629"
            stroke="#087c68"
            strokeDasharray="4 4"
            strokeWidth={2}
          />
        )}
        {!rectangular &&
          guide &&
          hover.cursor &&
          anchors.length > 0 &&
          (mode === 'trace' || anchors.length === 1) && (
            <line
              x1={anchors.at(-1).x}
              y1={anchors.at(-1).y}
              x2={guide.x}
              y2={guide.y}
              stroke="#087c68"
              strokeDasharray="4 4"
              strokeWidth="2"
            />
          )}
        {segments.map(([a, b], i) => {
          const mid = screen(center([a, b]))
          if (dist(a, b) * ratio < 84) return null
          return (
            <g key={i}>
              <rect x={mid.x - 34} y={mid.y - 10} width={68} height={20} rx={5} fill="#183731" />
              <text x={mid.x} y={mid.y + 4} fontSize={11} fill="white" textAnchor="middle">
                {formatLength(dist(a, b))}
              </text>
            </g>
          )
        })}
        {anchors.map((p, i) => (
          <g
            key={i}
            tabIndex={0}
            data-anchor={i}
            aria-label={'Point ' + (i + 1)}
            aria-describedby="sf-cap-keys"
          >
            {mode === 'trace' && i === 0 && anchors.length >= 3 && (
              <circle cx={p.x} cy={p.y} r={14} fill="#12b58945" />
            )}
            <circle
              cx={p.x}
              cy={p.y}
              r={mode === 'trace' ? 5.5 : 8}
              fill="#fff"
              stroke="#087c68"
              strokeWidth="2.5"
            />
            <circle cx={p.x} cy={p.y} r={2} fill="#087c68" />
          </g>
        ))}
        {guide && (
          <g stroke="#087c68" strokeWidth={1.5}>
            <line x1={guide.x - 18} y1={guide.y} x2={guide.x + 18} y2={guide.y} />
            <line x1={guide.x} y1={guide.y - 18} x2={guide.x} y2={guide.y + 18} />
          </g>
        )}
        {hover?.dragging && h > 180 && (
          <svg
            className="sf-cap-loupe"
            width={104}
            height={104}
            x={clamp(guide.x - 52, 4, w - 108)}
            y={guide.y > 136 ? guide.y - 132 : guide.y + 22}
            aria-hidden="true"
          >
            <rect width="100%" height="100%" fill="white" />
            <image
              href={image.src}
              x={52 - hover.x * ratio * 3}
              y={52 - hover.y * ratio * 3}
              width={image.w * ratio * 3}
              height={image.h * ratio * 3}
            />
            <path d="M0 52H104 M52 0V104" fill="none" stroke="#087c68" strokeWidth="1.5" />
            <rect width="100%" height="100%" fill="none" stroke="#087c68" strokeWidth="5" />
          </svg>
        )}
      </svg>
      <span id="sf-cap-keys" hidden>
        Arrow keys move a point by one pixel. Hold Shift to move by ten. Press Enter on the plan to add
        a point. Use Tab to select points.
      </span>
      {view.zoom > 1 && <output className="sf-cap-zoom">{Math.round(view.zoom * 100)}%</output>}
      <div className="sf-cap-tools">
        <IconButton label="Zoom out" disabled={view.zoom <= 1} onClick={() => zoomTo(view.zoom / 1.4)}>
          <Minus />
        </IconButton>
        <IconButton label="Fit drawing" onClick={() => setView(fit)}>
          <Focus />
        </IconButton>
        <IconButton label="Zoom in" disabled={view.zoom >= 24} onClick={() => zoomTo(view.zoom * 1.4)}>
          <Plus />
        </IconButton>
        {mode === 'trace' && (
          <>
            <IconButton
              label="Draw rectangle with two corners"
              aria-pressed={rectangular}
              disabled={points.length > 1}
              onClick={toggleRectangle}
            >
              <Square />
            </IconButton>
            <IconButton label="Snap to walls and corners" aria-pressed={snap} onClick={toggleSnap}>
              <Magnet />
            </IconButton>
          </>
        )}
        {mode !== 'paper' && mode !== 'review' && (
          <IconButton label="Undo point" onClick={undo} disabled={!points.length}>
            <Undo2 />
          </IconButton>
        )}
        {mode !== 'paper' && mode !== 'review' && (
          <IconButton label="Redo point" onClick={redo} disabled={!canRedo}>
            <Redo2 />
          </IconButton>
        )}
      </div>
    </div>
  )
}

export default function Capture({ units, onCapture, onClose }) {
  const dialog = useRef(null)
  const file = useRef(null)
  const camera = useRef(null)
  const [mode, setMode] = useState('source')
  const [image, setImage] = useState(null)
  const [original, setOriginal] = useState(null)
  const [points, setPoints] = useState([])
  const [line, setLine] = useState([])
  const [rooms, setRooms] = useState([])
  const [length, setLength] = useState('')
  const [review, setReview] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [scanMessage, setScanMessage] = useState('')
  const [name, setName] = useState('')
  const [snap, setSnap] = useState(true)
  const [rectangular, setRectangular] = useState(false)
  const [future, setFuture] = useState([])
  const [paperW, setPaperW] = useState('297')
  const [paperH, setPaperH] = useState('210')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dropping, setDropping] = useState(false)
  const [confirm, setConfirm] = useState('')
  const scale = metresPerPixel(line, length, units)
  const calibrationError = useMemo(
    () => image && scaleError(image, line, length, units, rooms),
    [image, line, length, units, rooms],
  )
  const ratio = Number(paperW) / Number(paperH)
  const matrix = mode === 'paper' && paperMap(points)
  const tracing = mode === 'trace'
  const drawing = mode === 'scale' ? line : points
  const areaLabel = (pts) => areaText(area(pts) * scale ** 2, units)
  const fallbackName = useMemo(() => nextName(rooms), [rooms])
  const dirty = rooms.length > 0 || (mode !== 'paper' && points.length > 0)
  const description = rectangular
    ? 'Tap opposite corners of the room.'
    : 'Tap the first corner to close. Drag a point to adjust.'
  const issue = error || (mode === 'scale' && calibrationError)
  const title = {
    source: 'Trace a plan',
    camera: 'Take a photo',
    scale: 'Set the scale',
    paper: 'Straighten paper',
    trace: 'Trace rooms',
    review: 'Review detected rooms',
  }[mode]

  useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  useEffect(() => {
    if (mode !== 'source' || busy) return
    const paste = (event) => {
      const file = event.clipboardData?.files?.[0]
      if (file) {
        event.preventDefault()
        load(file)
      }
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [mode, busy])

  function close() {
    if (confirm) setConfirm('')
    else if (dirty || review?.edited) setConfirm('exit')
    else onClose()
  }

  function changeDrawing(next, pending = []) {
    if (next.length > 200) {
      setError('Use at most 200 corners per room.')
      return
    }
    setError('')
    setScanMessage('')
    setFuture(pending)
    if (mode === 'scale') setLine(next)
    else setPoints(next)
  }

  const undo = () => drawing.length && changeDrawing(drawing.slice(0, -1), [drawing.at(-1), ...future])
  const redo = () => {
    if (!future.length) return
    setRectangular(false)
    changeDrawing([...drawing, future[0]], future.slice(1))
  }

  function setPlan(plan) {
    setImage(plan)
    setReview(null)
    setScanMessage('')
    setRectangular(false)
    setFuture([])
    setLine([])
    setLength('')
    setPoints([])
    setRooms([])
    setName('')
    setError('')
    setMode('scale')
  }

  function restart() {
    setPlan(null)
    setOriginal(null)
    setMode('source')
    setConfirm('')
  }

  function takePhoto() {
    if (navigator.mediaDevices?.getUserMedia && !matchMedia('(pointer:coarse)').matches) {
      setMode('camera')
      setError('')
    } else camera.current.click()
  }

  function choose(plan) {
    setOriginal(plan)
    setPlan(plan)
  }

  async function load(selected) {
    if (busy || !selected) return
    setBusy(true)
    try {
      choose(await readPlan(selected))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  function paper() {
    const w = image.w,
      h = image.h
    setPaperW(w >= h ? '297' : '210')
    setPaperH(w >= h ? '210' : '297')
    setPoints(
      [
        [0.08, 0.08],
        [0.92, 0.08],
        [0.92, 0.92],
        [0.08, 0.92],
      ].map(([x, y]) => ({ x: x * w, y: y * h })),
    )
    setMode('paper')
    setError('')
  }

  async function adjust(warp) {
    setBusy(true)
    try {
      setPlan(await reframe(image, warp ? matrix : null, ratio))
    } catch {
      setError(CANVAS_ERROR)
    } finally {
      setBusy(false)
    }
  }

  function startTrace() {
    if (!scale || calibrationError || scanning || busy) return
    setFuture([])
    setScanMessage('')
    setMode('trace')
    setError('')
  }

  function useReference() {
    changeDrawing([
      { x: 140, y: 775 },
      { x: 1140, y: 775 },
    ])
    setLength(units === 'ft' ? '32.81' : '10')
  }

  async function detect() {
    if (!scale || calibrationError || dirty || scanning || busy) return
    setScanMessage('')
    if (Math.max(image.w, image.h) * scale > 200) {
      setScanMessage(
        'Detection supports drawings up to 200 m across. Check the scale or crop the plan with Straighten.',
      )
      return
    }
    if (review?.scale === scale) {
      setMode('review')
      return
    }
    setScanning(true)
    try {
      const source = new Image()
      source.src = image.src
      await source.decode()
      // All input paths (including perspective correction) already cap the
      // raster at 1920 px. Analyze those same pixels to preserve calibration.
      if (!dialog.current?.open) return
      const ctx = canvas(image.w, image.h)
      ctx.drawImage(source, 0, 0)
      const detections = await recognizePlan(ctx.getImageData(0, 0, image.w, image.h), scale)
      if (!dialog.current?.open) return
      if (!detections.length) {
        setScanMessage(
          'No enclosed rooms found. Try a straighter, clearer drawing with dark walls, or trace rooms manually.',
        )
        return
      }
      // The practice sheet supplies the two labels explicitly. For imports,
      // keep the recognizer's editable suggestions based on room dimensions.
      if (image.sample && detections.length === 2) {
        for (const room of detections) {
          const left = roomCenter(room.points).x / scale < 740
          room.name = left ? 'Living' : 'Studio'
          room.kind = left ? 'living' : 'office'
        }
      }
      setReview(createReview(detections, scale))
      setMode('review')
    } catch {
      setScanMessage('Could not analyze the drawing. You can still trace rooms with this scale.')
    } finally {
      setScanning(false)
    }
  }

  function finishedRooms() {
    if (!points.length) return rooms
    const message = roomError(points, scale, rooms, units)
    if (message) {
      setError(message)
      return null
    }
    return [...rooms, { name: name.trim() || fallbackName, points }]
  }

  function finish() {
    const all = finishedRooms()
    if (!all) return
    setRooms(all)
    setName('')
    changeDrawing([])
  }

  function addFloor() {
    const all = finishedRooms()
    if (!all?.length) return
    onCapture({
      rooms: all.map((room) => ({ name: room.name, points: inMetres(room.points, scale) })),
      underlay: { src: image.src, x: 0, y: 0, w: image.w * scale, h: image.h * scale },
    })
  }

  function key(event) {
    event.stopPropagation()
    if (
      event.target.tagName === 'INPUT' ||
      confirm ||
      mode === 'paper' ||
      mode === 'review' ||
      scanning
    )
      return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
    }
  }

  return (
    <dialog
      ref={dialog}
      className="sf-cap"
      aria-labelledby="sf-cap-title"
      onKeyDown={key}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <div className="sf-cap-frame" inert={!!confirm}>
        <header className="sf-cap-head">
          <span className="sf-cap-badge">
            <ScanLine />
          </span>
          <h2 id="sf-cap-title">{title}</h2>
          <ol aria-label="Trace steps">
            {['Image', 'Scale', 'Rooms'].map((step, i) => {
              const index =
                mode === 'source' || mode === 'camera' ? 0 : tracing || mode === 'review' ? 2 : 1
              return (
                <li key={step} aria-current={index === i ? 'step' : undefined}>
                  {i > 0 && <ChevronRight size={14} />}
                  <span>{i < index ? <Check size={12} /> : i + 1}</span> {step}
                </li>
              )
            })}
          </ol>
          <IconButton label="Close plan capture" onClick={close}>
            <X />
          </IconButton>
        </header>
        {mode === 'camera' ? (
          <CameraPreview onPhoto={choose} onCancel={restart} />
        ) : mode === 'source' ? (
          <div className="sf-cap-start">
            <div
              className="sf-cap-drop"
              data-drag={dropping}
              onDragOver={(e) => {
                e.preventDefault()
                setDropping(true)
              }}
              onDragLeave={() => setDropping(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDropping(false)
                load(e.dataTransfer.files[0])
              }}
            >
              <span className="sf-cap-file">
                <FileImage size={34} strokeWidth={1.6} />
              </span>
              <h3>Start with a measured drawing</h3>
              <p>
                Drop, paste or photograph a flat plan. Mark one known length, then detect rooms on this
                device or trace the walls by hand.
              </p>
              <div className="sf-cap-buttons">
                <button
                  type="button"
                  className="sf-cap-primary"
                  disabled={busy}
                  onClick={() => file.current.click()}
                >
                  <Upload /> Choose image
                </button>
                <button type="button" disabled={busy} onClick={takePhoto}>
                  <Camera /> Take photo
                </button>
              </div>
              <input
                ref={file}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  load(e.target.files[0])
                  e.target.value = ''
                }}
              />
              <input
                ref={camera}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={(e) => {
                  load(e.target.files[0])
                  e.target.value = ''
                }}
              />
              <small>{busy ? 'Reading image…' : 'JPEG, PNG or WebP · Stays on this device'}</small>
              {error && <p role="alert">{error}</p>}
            </div>
            <button
              type="button"
              className="sf-cap-link"
              disabled={busy}
              onClick={() => choose(practice(units))}
            >
              Try a sample drawing <ArrowRight />
            </button>
          </div>
        ) : mode === 'review' ? (
          <RecognitionReview
            Board={TraceBoard}
            image={image}
            units={units}
            review={review}
            setReview={setReview}
            back={() => setMode('scale')}
            onAdd={(rooms, furnish) =>
              onCapture({
                rooms,
                furnish,
                automatic: true,
                underlay: { src: image.src, x: 0, y: 0, w: image.w * scale, h: image.h * scale },
              })
            }
          />
        ) : (
          <main className="sf-cap-work" inert={scanning} aria-busy={scanning}>
            <TraceBoard
              key={mode}
              {...{ image, mode, rooms, scale, units, snap, undo, redo }}
              canRedo={!!future.length}
              rectangular={tracing && rectangular}
              toggleRectangle={() => setRectangular(!rectangular)}
              points={drawing}
              setPoints={changeDrawing}
              onFinish={finish}
              toggleSnap={() => setSnap(!snap)}
            />
            <div className="sf-cap-side">
              <div className="sf-cap-fields">
                {mode === 'scale' && (
                  <>
                    <h3>{line.length < 2 ? 'Mark a known length' : 'Enter its actual length'}</h3>
                    <p>
                      {line.length < 2
                        ? 'Tap both ends of a dimension line or wall. Longer spans give a better scale.'
                        : 'Drag either point to fine-tune its position.'}
                    </p>
                    {image.sample && line.length < 2 && (
                      <button type="button" className="sf-cap-sample" onClick={useReference}>
                        <Ruler /> Use {units === 'ft' ? '32.81 ft' : '10 m'} reference
                      </button>
                    )}
                    <label>
                      Distance ({units})
                      <input
                        type="number"
                        step="any"
                        min="0"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={length}
                        onChange={(e) => {
                          setError('')
                          setScanMessage('')
                          setLength(e.target.value)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && scale) startTrace()
                        }}
                      />
                    </label>
                    {scale > 0 && !issue && (
                      <small>
                        Full drawing · {lengthText(image.w * scale, units)} ×{' '}
                        {lengthText(image.h * scale, units)}
                      </small>
                    )}
                    <div className="sf-cap-buttons">
                      <button type="button" onClick={paper} disabled={busy || dirty}>
                        <Crop /> Straighten
                      </button>
                      <button type="button" onClick={() => adjust(false)} disabled={busy || dirty}>
                        <RotateCw /> Rotate
                      </button>
                    </div>
                    {image !== original && !dirty && (
                      <button
                        className="sf-cap-link"
                        type="button"
                        disabled={busy}
                        onClick={() => setPlan(original)}
                      >
                        Reset image
                      </button>
                    )}
                    {!dirty && (
                      <small className="sf-cap-hint">
                        Straight, high-contrast walls work best. You can review detected doors and
                        windows.
                      </small>
                    )}
                  </>
                )}
                {mode === 'paper' && (
                  <>
                    <h3>Match the paper corners</h3>
                    <p>
                      Drag the four handles onto the sheet. Enter its actual width and height in the
                      same unit, such as 297 × 210 for A4.
                    </p>
                    <div className="sf-cap-buttons">
                      <label>
                        Width
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={paperW}
                          onChange={(e) => setPaperW(e.target.value)}
                        />
                      </label>
                      <label>
                        Height
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={paperH}
                          onChange={(e) => setPaperH(e.target.value)}
                        />
                      </label>
                    </div>
                    {!matrix ? (
                      <p role="alert">Keep the corners in order and spread them apart.</p>
                    ) : (
                      !(paperW > 0 && paperH > 0 && ratio >= 0.1 && ratio <= 10) && (
                        <p role="alert">Use positive dimensions with a ratio between 1:10 and 10:1.</p>
                      )
                    )}
                  </>
                )}
                {tracing && (
                  <>
                    <h3>
                      {rectangular
                        ? 'Draw a rectangle'
                        : points.length
                          ? 'Trace the perimeter'
                          : rooms.length
                            ? 'Add another room'
                            : 'Tap the room corners'}
                    </h3>
                    <p>
                      {description} {snap ? 'Snapping is on.' : 'Snapping is off.'}
                    </p>
                    <label>
                      Room name
                      <input
                        type="text"
                        maxLength="60"
                        placeholder={fallbackName}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>
                    <div className="sf-cap-summary" aria-live="polite">
                      <span>
                        {points.length} {points.length === 1 ? 'corner' : 'corners'}
                      </span>
                      {points.length >= 3 && <strong>{areaLabel(points)}</strong>}
                    </div>
                    <button type="button" onClick={finish} disabled={points.length < 3}>
                      <Check /> Finish room
                    </button>
                    {rooms.length > 0 && (
                      <ul aria-label="Traced rooms">
                        {rooms.map((room, i) => (
                          <li key={i}>
                            <span>
                              {i + 1}. {room.name}
                              <small>{areaLabel(room.points)}</small>
                            </span>
                            <IconButton
                              label={'Edit ' + room.name}
                              disabled={!!points.length}
                              onClick={() => {
                                setRectangular(false)
                                setName(room.name)
                                changeDrawing(room.points)
                                setRooms(rooms.filter((r) => r !== room))
                              }}
                            >
                              <Pencil />
                            </IconButton>
                            <IconButton
                              label={'Remove ' + room.name}
                              onClick={() => {
                                setRooms(rooms.filter((r) => r !== room))
                                setError('')
                              }}
                            >
                              <Trash2 />
                            </IconButton>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
              {issue && <p role="alert">{issue}</p>}
              {mode === 'scale' && scanMessage && <p role="alert">{scanMessage}</p>}
              <div className={'sf-cap-footer' + (mode === 'scale' && !dirty ? ' sf-cap-routes' : '')}>
                {tracing && (
                  <button
                    type="button"
                    className="sf-cap-primary"
                    onClick={addFloor}
                    disabled={!rooms.length && !points.length}
                  >
                    Add floor <ArrowRight />
                  </button>
                )}
                {mode === 'scale' && !dirty && (
                  <button
                    type="button"
                    className="sf-cap-primary"
                    onClick={detect}
                    disabled={!scale || !!issue || busy || scanning}
                  >
                    <ScanLine />{' '}
                    {scanning
                      ? 'Detecting…'
                      : review?.scale === scale
                        ? 'Review rooms'
                        : 'Detect rooms'}
                  </button>
                )}
                {mode === 'scale' && (
                  <button
                    type="button"
                    className={dirty ? 'sf-cap-primary' : undefined}
                    onClick={startTrace}
                    disabled={!scale || !!issue || busy || scanning}
                  >
                    Trace rooms {dirty && <ArrowRight />}
                  </button>
                )}
                {mode === 'paper' && (
                  <button
                    type="button"
                    className="sf-cap-primary"
                    onClick={() => adjust(true)}
                    disabled={
                      !matrix || !(paperW > 0 && paperH > 0 && ratio >= 0.1 && ratio <= 10) || busy
                    }
                  >
                    {busy ? 'Adjusting…' : 'Apply correction'} <Check />
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  aria-label={mode === 'scale' ? 'Image' : undefined}
                  title={mode === 'scale' ? 'Image' : undefined}
                  onClick={() => {
                    setError('')
                    setFuture([])
                    if (tracing) setMode('scale')
                    if (mode === 'paper') {
                      setMode('scale')
                      setPoints([])
                    }
                    if (mode === 'scale') {
                      if (dirty || review?.edited) setConfirm('image')
                      else restart()
                    }
                  }}
                >
                  <ArrowLeft />{' '}
                  {tracing ? 'Scale' : mode === 'scale' ? (dirty ? 'Image' : '') : 'Cancel'}
                </button>
              </div>
            </div>
          </main>
        )}
      </div>
      {confirm && (
        <div className="sf-cap-confirm" role="alertdialog" aria-label="Discard tracing?">
          <div>
            <h3>Discard the traced rooms?</h3>
            <p>Your current floor stays as it is. This tracing will be lost.</p>
            <div className="sf-cap-buttons">
              <button type="button" autoFocus onClick={() => setConfirm('')}>
                Keep editing
              </button>
              <button type="button" onClick={confirm === 'image' ? restart : onClose}>
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  )
}
