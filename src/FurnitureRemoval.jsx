import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, ImagePlus, Paintbrush, ScanLine, Shield, Undo2 } from 'lucide-react'
import { freePin, uid } from './geometry.js'
import { furniture } from './model.js'
import { replace } from './operations.js'
import { download } from './storage.js'
import { composeRemovalMask, reviewRegions, scaledSize } from './removalMask.js'
import { clearPlanFurniture } from './removalPlan.js'
import { loadRemovalPhoto, nativeRemovalMasks, removalJob, removalOutput } from './removalPhoto.js'
import './removal.css'

const empty = { selected: [], strokes: [] }

function usePhotoURL(blob) {
  const [url, setURL] = useState('')
  useEffect(() => {
    if (!blob) {
      setURL('')
      return
    }
    const next = URL.createObjectURL(blob)
    setURL(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

function MaskPreview({
  photo,
  result,
  regions,
  edit,
  view,
  setView,
  brushMode,
  radius,
  highlight,
  apply,
  setCoverage,
  busy,
}) {
  const maskCanvas = useRef(null)
  const active = useRef(null)
  const frame = useRef(0)
  const [draft, setDraft] = useState(null)
  const [cursor, setCursor] = useState(null)
  const original = usePhotoURL(photo.original)
  const after = usePhotoURL(result?.blob)
  const { width, height } = photo.image
  const [w, h] = scaledSize(width, height, 400)
  const buffers = useMemo(
    () => composeRemovalMask(w, h, regions, edit.selected, edit.strokes),
    [w, h, regions, edit],
  )

  useEffect(() => setCoverage(buffers.area / (w * h)), [buffers, w, h, setCoverage])
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  useEffect(() => {
    if (view !== 'mask' || !maskCanvas.current) return
    const { mask, protectedMask } = draft
      ? composeRemovalMask(w, h, regions, edit.selected, [...edit.strokes, draft])
      : buffers
    const focused = regions.find((region) => region.id === highlight)
    const outline = focused && composeRemovalMask(w, h, [focused], [focused.id], [])
    const edge = outline && (focused.kind === 'opening' ? outline.protectedMask : outline.mask)
    const context = maskCanvas.current.getContext('2d')
    const pixels = context.createImageData(w, h)
    for (let i = 0; i < mask.length; i++) {
      const offset = i * 4
      if (edge?.[i] && (!edge[i - 1] || !edge[i + 1] || !edge[i - w] || !edge[i + w])) {
        pixels.data[offset] = 255
        pixels.data[offset + 1] = 231
        pixels.data[offset + 2] = 174
        pixels.data[offset + 3] = 250
      } else if (protectedMask[i]) {
        pixels.data[offset] = 45
        pixels.data[offset + 1] = 216
        pixels.data[offset + 2] = 188
        pixels.data[offset + 3] = 87
      } else if (mask[i]) {
        pixels.data[offset] = 241
        pixels.data[offset + 1] = 111
        pixels.data[offset + 2] = 37
        pixels.data[offset + 3] = 127
      }
    }
    context.putImageData(pixels, 0, 0)
  }, [view, buffers, draft, regions, edit, highlight, w, h])

  function point(event) {
    const box = event.currentTarget.getBoundingClientRect()
    return [
      Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
      Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)),
    ]
  }
  function start(event) {
    if (!brushMode || busy || active.current || event.button > 0) return
    setCursor(null)
    event.currentTarget.setPointerCapture(event.pointerId)
    active.current = { id: event.pointerId, points: [point(event)], mode: brushMode, radius }
    setDraft(active.current)
  }
  function move(event) {
    const current = active.current
    if (current?.id !== event.pointerId) return
    const next = point(event)
    const [x, y] = current.points.at(-1)
    if (Math.hypot(next[0] - x, next[1] - y) < 0.001) return
    current.points.push(next)
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0
        if (active.current) setDraft({ ...active.current, points: [...active.current.points] })
      })
  }
  function end(event, commit) {
    const current = active.current
    if (current?.id !== event.pointerId) return
    active.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    setDraft(null)
    if (commit) {
      const { points, mode, radius } = current
      apply({
        ...edit,
        strokes: [...edit.strokes, { points: [...points, point(event)], mode, radius }],
      })
    }
  }
  function key(event) {
    if (!brushMode || busy) return
    const [x, y] = cursor || [0.5, 0.5]
    const n = event.shiftKey ? 0.05 : 0.014
    const offsets = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] }
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      apply({ ...edit, strokes: [...edit.strokes, { points: [[x, y]], mode: brushMode, radius }] })
    } else if (Object.hasOwn(offsets, event.key)) {
      event.preventDefault()
      const [dx, dy] = offsets[event.key]
      setCursor([Math.max(0, Math.min(1, x + dx)), Math.max(0, Math.min(1, y + dy))])
    }
  }

  return (
    <figure className="sf-removal-stage">
      <div className="sf-removal-tabs" role="group" aria-label="Photo view">
        {[
          ['mask', 'Review mask'],
          ['original', 'Original'],
          ['result', 'Result'],
        ].map(([id, label]) => (
          <button
            key={id}
            disabled={id === 'result' && !result}
            aria-pressed={view === id}
            onClick={() => setView(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="sf-removal-photo">
        <div className="sf-removal-frame" style={{ '--ratio': width / height }}>
          <img
            src={(view === 'result' && after) || original || undefined}
            alt={
              view === 'result' ? 'Room photo with selected areas reconstructed' : 'Original room photo'
            }
            width={width}
            height={height}
            draggable={false}
          />
          {view === 'mask' && (
            <canvas
              ref={maskCanvas}
              width={w}
              height={h}
              role="img"
              aria-label={
                brushMode
                  ? 'Editable removal mask. Arrows move brush, Enter paints.'
                  : 'Removal and protection masks'
              }
              tabIndex={brushMode && !busy ? 0 : undefined}
              className={brushMode && !busy ? 'is-brushing' : undefined}
              onPointerDown={start}
              onPointerMove={move}
              onPointerUp={(e) => end(e, true)}
              onPointerCancel={(e) => end(e, false)}
              onLostPointerCapture={(e) => end(e, false)}
              onKeyDown={key}
            />
          )}
          {view === 'mask' && brushMode && cursor && (
            <span
              className="sf-removal-cursor"
              style={{ left: cursor[0] * 100 + '%', top: cursor[1] * 100 + '%' }}
            />
          )}
        </div>
      </div>
      <figcaption>
        <span title={photo.name}>{photo.name}</span>
        {view === 'mask' && (
          <div className="sf-removal-legend">
            <span>Remove</span>
            <span>Protect</span>
          </div>
        )}
        {view === 'result' && <span>Edited preview</span>}
      </figcaption>
    </figure>
  )
}

function PlanFurniture({ project, floor, room, commitFloors, run, busy }) {
  const [scope, setScope] = useState(room ? 'room' : 'floor')
  const preview = useMemo(
    () => clearPlanFurniture(project.floors, { scope, floorId: floor.id, roomId: room?.id }),
    [project.floors, scope, floor.id, room?.id],
  )
  const { removed, rooms, types } = preview
  const items = removed + (removed === 1 ? ' movable item' : ' movable items')
  const affected = rooms + (rooms === 1 ? ' room' : ' rooms')

  return (
    <details className="sf-removal-plan">
      <summary>Clear plan furniture</summary>
      <div>
        <label>
          Plan scope
          <select value={scope} onChange={(event) => setScope(event.target.value)} disabled={busy}>
            {room && <option value="room">Selected room · {room.name}</option>}
            <option value="floor">Current floor · {floor.name}</option>
            <option value="project">All floors</option>
          </select>
        </label>
        <p role="status">
          {removed ? items + ' in ' + affected : 'No movable furniture in this selection.'}
        </p>
        {!!removed && (
          <ul aria-label="Furniture to remove">
            {[...types]
              .sort(([a], [b]) => furniture[a][0].localeCompare(furniture[b][0]))
              .map(([type, count]) => (
                <li key={type}>
                  {furniture[type][0]} × {count}
                </li>
              ))}
          </ul>
        )}
        <p>Fixed fixtures, stairs and field notes stay in the plan.</p>
        <button
          type="button"
          disabled={busy || !removed}
          onClick={() => run(() => commitFloors(preview.floors, 'Removed ' + items, true))}
        >
          Remove plan furniture
        </button>
      </div>
    </details>
  )
}

export default function FurnitureRemoval({ project, floor, room, commit, commitFloors, run }) {
  const [photo, setPhoto] = useState(null)
  const [regions, setRegions] = useState([])
  const [edit, setEdit] = useState(empty)
  const [history, setHistory] = useState([])
  const [brushMode, setBrush] = useState(null)
  const [radius, setRadius] = useState(0.026)
  const [view, setView] = useState('mask')
  const [highlight, setHighlight] = useState(null)
  const [coverage, setCoverage] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, fail] = useState('')
  const [result, setResult] = useState(null)
  const [saved, setSaved] = useState(null)
  const operation = useRef(null)
  useEffect(() => () => operation.current?.abort(), [])
  const notes = room?.notes.filter((note) => note.photo) || []
  const current = result?.edit === edit ? result : null
  const candidates = regions.filter((region) => region.kind !== 'opening')
  const openings = regions.filter((region) => region.kind === 'opening')

  async function work(label, action) {
    operation.current?.abort()
    const controller = new AbortController()
    operation.current = controller
    setBusy(label)
    fail('')
    try {
      await action(controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) fail(e.message || 'The photo could not be processed.')
    } finally {
      if (operation.current === controller) {
        operation.current = null
        if (!controller.signal.aborted) setBusy('')
      }
    }
  }
  function cancel() {
    operation.current?.abort()
    operation.current = null
    setBusy('')
  }
  function choosePhoto(source, name) {
    return work('Finding furniture…', async (signal) => {
      const pixels = await loadRemovalPhoto(source, signal)
      signal.throwIfAborted()
      setPhoto({ id: uid(), image: pixels.image, original: pixels.original, name })
      setRegions([])
      setEdit(empty)
      setHistory([])
      setBrush(null)
      setHighlight(null)
      setView('mask')
      setResult(null)
      setSaved(null)
      const [browser, native] = await Promise.all([
        removalJob('detect', pixels.thumbnail, signal),
        nativeRemovalMasks(pixels.base64, signal),
      ])
      signal.throwIfAborted()
      const found = reviewRegions(native, browser)
      const known = found.some((region) => region.kind === 'furniture')
      setRegions(found)
      setEdit({
        selected: found
          .filter(
            (region) =>
              region.kind === 'opening' ||
              region.kind === 'furniture' ||
              (!known && region.kind === 'candidate'),
          )
          .map(({ id }) => id),
        strokes: [],
      })
    })
  }
  function apply(next) {
    setHistory((previous) => [...previous.slice(-39), edit])
    setEdit(next)
    setView('mask')
    fail('')
  }
  function undo() {
    setEdit(history.at(-1))
    setHistory(history.slice(0, -1))
    setView('mask')
    fail('')
  }
  function toggle(id) {
    apply({
      ...edit,
      selected: edit.selected.includes(id)
        ? edit.selected.filter((item) => item !== id)
        : [...edit.selected, id],
    })
  }
  function render() {
    return work('Reconstructing background…', async (signal) => {
      const output = await removalJob('fill', { image: photo.image, regions, ...edit }, signal)
      signal.throwIfAborted()
      const images = await removalOutput(output)
      signal.throwIfAborted()
      setResult({ ...images, edit })
      setBrush(null)
      setView('result')
    })
  }
  function save() {
    return run(() => {
      const note = {
        id: uid(),
        ...freePin(room),
        title: 'Furniture removal preview',
        text:
          'Edited copy of ' + photo.name + '. Concealed areas were estimated from the visible photo.',
        status: 'Open',
        photo: current.note,
      }
      commit(
        { ...floor, rooms: replace(floor.rooms, { ...room, notes: [...room.notes, note] }) },
        'Edited photo saved to Field notes',
        false,
      )
      setSaved(current)
    })
  }

  const showRegion = (region) => (
    <label
      key={region.id}
      className="sf-removal-region"
      onPointerEnter={() => setHighlight(region.id)}
      onPointerLeave={() => setHighlight(null)}
      onFocus={() => setHighlight(region.id)}
      onBlur={() => setHighlight(null)}
    >
      <input
        type="checkbox"
        checked={edit.selected.includes(region.id)}
        disabled={!!busy}
        onChange={() => toggle(region.id)}
      />
      {region.name}
    </label>
  )
  return (
    <>
      <div className="fs-view sf-removal-workspace">
        {photo ? (
          <MaskPreview
            key={photo.id}
            {...{
              photo,
              regions,
              edit,
              view,
              setView,
              brushMode,
              radius,
              highlight,
              apply,
              setCoverage,
            }}
            result={current}
            busy={!!busy}
          />
        ) : (
          <div className="sf-removal-empty">
            <ImagePlus size={32} strokeWidth={1.4} aria-hidden="true" />
            <h3>Choose a room photo</h3>
            <p>Furniture candidates appear as editable masks.</p>
          </div>
        )}
        {photo && !!busy && (
          <div className="sf-removal-busy">
            <span role="status">{busy}</span>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        )}
      </div>
      <div className="fs-controls sf-removal-controls">
        <div>
          <h3>Furniture removal</h3>
          <p>
            {photo
              ? 'Photo processing stays on this device.'
              : 'Clear movable items from the plan or edit a room photo.'}
          </p>
        </div>
        <label className="fs-upload">
          <ScanLine size={17} aria-hidden="true" />
          {photo ? 'Choose another photo' : 'Upload a room photo'}
          <input
            aria-label="Upload a room photo"
            type="file"
            accept="image/*"
            disabled={!!busy}
            onChange={(e) => {
              const file = e.target.files[0]
              e.target.value = ''
              if (file) choosePhoto(file, file.name)
            }}
          />
        </label>
        {!!notes.length && (
          <label>
            Or use a Field note photo
            <select
              value=""
              disabled={!!busy}
              onChange={(e) => {
                const note = notes.find((item) => item.id === e.target.value)
                if (note) choosePhoto(note.photo, note.title || 'Field note photo')
              }}
            >
              <option value="">Select a saved photo</option>
              {notes.map((note) => (
                <option key={note.id} value={note.id}>
                  {note.title || 'Field note photo'}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && (
          <div className="fs-warning" role="alert">
            {error}
          </div>
        )}
        {!photo && !!busy && (
          <div className="sf-removal-busy">
            <span role="status">{busy}</span>
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          </div>
        )}
        {!photo && <PlanFurniture {...{ project, floor, room, commitFloors, run }} busy={!!busy} />}
        {photo && (
          <>
            <fieldset>
              <legend>Furniture candidates</legend>
              {candidates.length ? (
                candidates.map(showRegion)
              ) : (
                <p>
                  {busy === 'Finding furniture…'
                    ? 'Scanning the photo…'
                    : 'No distinct objects found. Use Add to mask to mark furniture.'}
                </p>
              )}
            </fieldset>
            {!!openings.length && (
              <fieldset className="sf-removal-protection">
                <legend>
                  <Shield size={14} aria-hidden="true" /> Protected openings
                </legend>
                {openings.map(showRegion)}
              </fieldset>
            )}
            <div className="sf-removal-refine">
              <div role="group" aria-label="Refine mask" className="fs-buttons">
                <button
                  type="button"
                  aria-pressed={brushMode === 'add'}
                  disabled={!!busy}
                  onClick={() => {
                    setBrush(brushMode === 'add' ? null : 'add')
                    setView('mask')
                  }}
                >
                  <Paintbrush size={14} aria-hidden="true" /> Add to mask
                </button>
                <button
                  type="button"
                  aria-pressed={brushMode === 'restore'}
                  disabled={!!busy}
                  onClick={() => {
                    setBrush(brushMode === 'restore' ? null : 'restore')
                    setView('mask')
                  }}
                >
                  Restore area
                </button>
                <button type="button" disabled={!!busy || !history.length} onClick={undo}>
                  <Undo2 size={14} aria-hidden="true" /> Undo mask edit
                </button>
              </div>
              {brushMode && (
                <label>
                  Brush size
                  <input
                    type="range"
                    min="0.008"
                    max="0.10"
                    step="0.002"
                    value={radius}
                    disabled={!!busy}
                    onChange={(e) => setRadius(e.target.valueAsNumber)}
                  />
                </label>
              )}
            </div>
            <button
              className="fs-primary"
              disabled={!!busy || coverage <= 0 || coverage > 0.72}
              onClick={render}
            >
              Remove selected areas
            </button>
            {coverage > 0.72 && <p role="status">Reduce the mask to keep enough visible background.</p>}
            {current && (
              <div className="sf-removal-output">
                <div className="fs-buttons">
                  <button
                    disabled={!!busy}
                    onClick={() =>
                      download(current.blob, photo.name.replace(/\.[^.]+$/, '') + '-edited.png')
                    }
                  >
                    <Download size={15} aria-hidden="true" /> Download edited photo
                  </button>
                  {room && (
                    <button
                      disabled={!!busy || room.notes.length >= 300 || saved === current}
                      onClick={save}
                    >
                      {saved === current ? 'Saved to Field notes' : 'Save to Field notes'}
                    </button>
                  )}
                </div>
                <p>Hidden surfaces are estimates. Compare with the original before sharing.</p>
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}
