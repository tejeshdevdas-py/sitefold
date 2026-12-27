import { download } from './storage.js'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Building2,
  Camera,
  Footprints,
  Layers,
  Maximize,
  Minus,
  Plus,
} from 'lucide-react'
import { areaText, area } from './geometry.js'
import { Furniture } from './Furniture.jsx'
import { bounds, wallSegments } from './sceneGeometry.js'
import { mountScene } from './sceneControls.js'
import { finishes } from './finishes.js'
import './scene.css'

const Building = lazy(() => import('./Building.jsx'))
const pair = (p) => [p.x, p.y].join(',')
const polygon = (points) => points.map(pair).join(' ')

const project = (p, z = 0) => ({ x: 0.88 * p.x - 0.475 * p.y, y: 0.32 * p.x + 0.6 * p.y - z * 0.74 })
function IsoFloor({ rooms, walls, full }) {
  const sorted = walls
    .slice()
    .sort((a, b) => project(a.a).y + project(a.b).y - project(b.a).y - project(b.b).y)
  return (
    <>
      {rooms.map((room) => (
        <polygon
          key={room.id}
          points={polygon(room.points.map((p) => project(p)))}
          fill={finishes[room.finish]?.color || room.color || '#eadac7'}
          stroke="#6b847e"
          strokeWidth=".025"
        />
      ))}
      <g transform="matrix(.88 .32 -.475 .6 0 0)">
        {rooms.flatMap((room) => room.items.map((item) => <Furniture key={item.id} data={item} />))}
      </g>
      {sorted.map(({ a, b, type, height }, i) => {
        const h = Math.min(full ? height : 1.08, type === 'window' ? 0.84 : height)
        return type === 'door' || type === 'passage' ? null : (
          <polygon
            key={i}
            points={polygon([project(a), project(b), project(b, h), project(a, h)])}
            fill={type === 'window' ? '#b5d8e1' : '#f6f3eb'}
            stroke="#688079"
            strokeWidth=".031"
          />
        )
      })}
    </>
  )
}

function Isometric({ rooms, walls, full }) {
  const { x, y, w, d } = bounds(
    rooms.flatMap((r) => r.points.flatMap((p) => [project(p), project(p, full ? r.height : 1.08)])),
  )
  return (
    <svg
      className="sf-scene-iso"
      role="img"
      aria-label="Isometric view of rooms and openings"
      viewBox={[x - 1, y - 1, w + 2, d + 2].join(' ')}
    >
      <IsoFloor rooms={rooms} walls={walls} full={full} />
    </svg>
  )
}

function ModeTabs({ mode, change, fallback }) {
  return (
    <div className="sf-scene-tabs" role="group" aria-label="3D view">
      {[
        [Box, 'Dollhouse'],
        [Building2, 'Building'],
        [Footprints, 'Walk'],
      ].map(
        ([Icon, name]) =>
          (!fallback || name !== 'Walk') && (
            <button type="button" key={name} aria-pressed={mode === name} onClick={() => change(name)}>
              <Icon size={16} /> {name}
            </button>
          ),
      )}
    </div>
  )
}

function ArrowPad({ viewer }) {
  return (
    <div className="sf-walk-pad" role="group" aria-label="Walk controls">
      {[
        ['ArrowUp', 'Walk forward', ArrowUp],
        ['ArrowLeft', 'Turn left', ArrowLeft],
        ['ArrowDown', 'Walk backward', ArrowDown],
        ['ArrowRight', 'Turn right', ArrowRight],
      ].map(([key, title, Icon]) => (
        <button
          key={key}
          type="button"
          aria-label={title}
          title={title}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            viewer.current?.press(key)
          }}
          onLostPointerCapture={() => viewer.current?.release(key)}
          onKeyDown={(e) => {
            if (['Enter', ' '].includes(e.key)) viewer.current?.press(key)
          }}
          onKeyUp={() => viewer.current?.release(key)}
          onBlur={() => viewer.current?.release(key)}
        >
          <Icon size={17} />
        </button>
      ))}
    </div>
  )
}

function Viewer({ rooms, units, onClose, mode, change }) {
  const canvas = useRef(null)
  const viewer = useRef(null)
  const marker = useRef(null)
  const walk = mode === 'Walk'
  const [full, setFull] = useState(false)
  const [fallback, setFallback] = useState(false)
  const [snapshotError, setSnapshotError] = useState(false)
  const [roomId, setRoomId] = useState(rooms[0].id)
  const walls = useMemo(() => wallSegments(rooms), [rooms])
  const extent = useMemo(() => bounds(rooms.flatMap((room) => room.points)), [rooms])
  const markerSize = Math.max(extent.w, extent.d) / 26
  useEffect(() => {
    if (fallback) return
    const surface = canvas.current
    const usePreview = () => {
      change('Dollhouse')
      setFallback(true)
    }
    let handle
    try {
      handle = mountScene(surface, rooms, walls, extent, (id, p) => {
        setRoomId(id)
        marker.current?.setAttribute(
          'transform',
          'translate(' + p.x + ' ' + p.y + ') rotate(' + (p.yaw * 180) / Math.PI + ')',
        )
      })
    } catch (error) {
      console.warn('3D preview unavailable', error)
    }
    if (!handle) {
      usePreview()
      return
    }
    surface.addEventListener('webglcontextlost', usePreview)
    viewer.current = handle
    return () => {
      surface.removeEventListener('webglcontextlost', usePreview)
      viewer.current = null
      handle.dispose()
    }
  }, [rooms, walls, extent, fallback])
  useEffect(() => {
    viewer.current?.setView(walk, full, roomId)
  }, [walk, full, roomId, rooms])

  function enterRoom(event) {
    if (walk) return
    const room = viewer.current?.roomAt(event.clientX, event.clientY)
    if (room) {
      setRoomId(room.id)
      change('Walk')
    }
  }
  async function saveSnapshot() {
    setSnapshotError(false)
    try {
      const blob = await viewer.current?.snapshot()
      if (!blob) throw Error()
      download(blob, walk ? 'sitefold-walk.png' : 'sitefold-dollhouse.png')
    } catch {
      setSnapshotError(true)
    }
  }
  return (
    <div className={'sf-scene' + (walk ? ' sf-scene-walk' : '')}>
      {fallback ? (
        <Isometric rooms={rooms} walls={walls} full={full} />
      ) : (
        <canvas
          ref={canvas}
          tabIndex={0}
          onDoubleClick={enterRoom}
          aria-label={
            walk
              ? 'First-person walkthrough. Use WASD to move and arrow keys to turn.'
              : 'Interactive 3D floor plan. Use arrows to orbit, plus or minus to zoom and Home to reset.'
          }
        />
      )}
      <div className="sf-scene-tools">
        <button type="button" aria-label="2D plan" title="Back to 2D plan" onClick={onClose}>
          <ArrowLeft size={16} /> <span>2D plan</span>
        </button>
        <ModeTabs mode={mode} change={change} fallback={fallback} />
        {!walk ? (
          <button
            type="button"
            aria-pressed={full}
            aria-label={full ? 'Full walls' : 'Cutaway'}
            title="Toggle full-height walls"
            onClick={() => setFull((value) => !value)}
          >
            <Layers size={16} /> <span>{full ? 'Full walls' : 'Cutaway'}</span>
          </button>
        ) : (
          <select
            value={roomId}
            aria-label="Jump to room"
            onChange={(event) => {
              viewer.current?.jump(event.target.value)
              canvas.current?.focus({ preventScroll: true })
            }}
          >
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {!fallback && (
        <button
          className="sf-scene-shot"
          type="button"
          title="Save view as PNG"
          aria-label="Save view as PNG"
          onClick={saveSnapshot}
        >
          <Camera size={17} />
        </button>
      )}
      {snapshotError && (
        <div role="alert" className="sf-scene-error">
          Could not save this view. Try a smaller window.
        </div>
      )}
      {walk && (
        <>
          <ArrowPad viewer={viewer} />
          <div className="sf-walk-map">
            <svg viewBox={[extent.x, extent.y, extent.w, extent.d].join(' ')} aria-label="Room map">
              {rooms.map((r) => (
                <polygon
                  key={r.id}
                  points={polygon(r.points)}
                  fill={r.id === roomId ? '#b6e4d7' : '#e5ece9'}
                  onClick={() => viewer.current?.jump(r.id)}
                >
                  <title>
                    {r.name} · {areaText(area(r.points), units)}
                  </title>
                </polygon>
              ))}
              <g pointerEvents="none">
                {walls.map(({ a, b, type }, i) =>
                  type === 'wall' || type === 'window' ? (
                    <line
                      key={i}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={type === 'window' ? '#649eb1' : '#5a6c66'}
                      strokeWidth={markerSize * 0.22}
                    />
                  ) : null,
                )}
              </g>
              <g ref={marker} pointerEvents="none">
                <path
                  d="M0 0 L-1 -2 L1 -2 Z"
                  transform={'scale(' + markerSize + ')'}
                  fill="#087c68"
                  opacity="0.57"
                />
                <circle
                  r={markerSize * 0.86}
                  fill="#087c68"
                  stroke="white"
                  strokeWidth={markerSize * 0.25}
                />
              </g>
            </svg>
          </div>
        </>
      )}
      {!walk && !fallback && (
        <div className="sf-scene-zoom">
          {[
            [Plus, 'Zoom in', () => viewer.current?.zoom(1.22)],
            [Minus, 'Zoom out', () => viewer.current?.zoom(1 / 1.22)],
            [Maximize, 'Reset view', () => viewer.current?.reset()],
          ].map(([Icon, name, fn]) => (
            <button key={name} type="button" title={name} aria-label={name} onClick={fn}>
              <Icon size={17} />
            </button>
          ))}
        </div>
      )}
      <div className="sf-scene-hint">
        {fallback
          ? 'Isometric preview · Enable WebGL 2 for a walkthrough'
          : walk
            ? 'Drag to look · WASD to move · Pick a room on the map'
            : 'Drag to orbit · Scroll to zoom · Double-click a room to enter'}
      </div>
    </div>
  )
}

export default function Scene({
  floor,
  units,
  onClose,
  project,
  onFloor,
  building,
  editExterior,
  alignStairs,
  exportBuilding,
}) {
  const [mode, change] = useState(
    floor.rooms.length && !building && !project?.exterior ? 'Dollhouse' : 'Building',
  )
  const floors = useMemo(() => project?.floors ?? [floor], [project?.floors, floor])
  const selected = floor.rooms.length ? floor : floors.find((f) => f.rooms.length)
  if (!selected)
    return (
      <div className="sf-scene sf-scene-empty">
        <Box size={36} />
        <p>Draw a room to see this floor in 3D.</p>
        <button type="button" onClick={onClose}>
          <ArrowLeft size={16} /> 2D plan
        </button>
      </div>
    )
  if (mode === 'Building' || !floor.rooms.length)
    return (
      <Suspense
        fallback={
          <div className="sf-none" role="status">
            Preparing building…
          </div>
        }
      >
        <Building
          initiallyStacked={building || !!project?.exterior}
          exterior={project?.exterior}
          editExterior={editExterior}
          alignStairs={alignStairs}
          exportBuilding={exportBuilding}
          floors={floors}
          floor={selected}
          units={units}
          onFloor={onFloor}
          onClose={onClose}
          IsoFloor={IsoFloor}
          tabs={(fallback) => (
            <ModeTabs
              mode="Building"
              fallback={fallback}
              change={(next) => {
                if (floor !== selected) onFloor?.(selected.id)
                change(next)
              }}
            />
          )}
        />
      </Suspense>
    )
  return (
    <Viewer
      key={floor.id}
      rooms={floor.rooms}
      units={units}
      onClose={onClose}
      mode={mode}
      change={change}
    />
  )
}
