import { useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  FilePlus2,
  Link2,
  LockKeyhole,
  MapPin,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import { area, areaText, dist, edges, lengthText, factor } from './geometry.js'
import { types } from './model.js'
import { cameraScale, cameraSource } from './cameraRoom.js'
import { download } from './storage.js'
import { mergeScans, maxScans } from './mergeScans.js'
import { readScans, unpackScans, packScans } from './scanBundle.js'
import MergePreview from './MergePreview.jsx'
import './mergeReview.css'

const noRooms = []
const methods = { door: 'Door', passage: 'Passage', wall: 'Tracked wall', manual: 'Matched wall' }

function WallPicker({ room, title, edge, change, units }) {
  return (
    <div className="sf-pair-scan">
      <strong>{room.name}</strong>
      <div>
        <MergePreview rooms={[room]} selected={room.id} units={units} numberWalls onSelect={() => {}} />
      </div>
      <label>
        {title}
        <select value={edge} onChange={(e) => change(Number(e.target.value))}>
          {edges(room.points).map(([a, b], i) => (
            <option key={i} value={i}>
              Wall {i + 1} · {lengthText(dist(a, b), units)}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

function MatchWalls({ source, targets, previous, units, apply, cancel }) {
  const prior = targets.find((t) => t.index === previous?.target)
  const [target, setTarget] = useState((prior || targets[0]).index)
  const [edge, setEdge] = useState(previous?.edge ?? 0)
  const [otherEdge, setOtherEdge] = useState(prior ? previous.otherEdge : 0)
  const [align, setAlign] = useState(previous?.align || 'center')
  const [offset, setOffset] = useState(String(+((previous?.offset || 0) * factor(units)).toFixed(3)))
  const [error, setError] = useState('')
  const fixed = targets.find((t) => t.index === target).room
  const confirm = () => {
    if (!Number.isFinite(Number(offset))) return setError('Enter a numeric offset.')
    const issue = apply({
      target,
      edge,
      otherEdge,
      align,
      offset: align === 'door' ? 0 : Number(offset) / factor(units),
    })
    if (issue) setError(issue)
  }
  return (
    <div className="sf-match-walls">
      <p>
        Pick the two faces of the same wall. Sitefold rotates the moving room and checks for overlaps.
      </p>
      <label>
        Connect to
        <select
          value={target}
          onChange={(e) => {
            setTarget(Number(e.target.value))
            setOtherEdge(0)
            setError('')
          }}
        >
          {targets.map((t) => (
            <option key={t.index} value={t.index}>
              {t.room.name}
            </option>
          ))}
        </select>
      </label>
      <div className="sf-match-pair">
        <WallPicker title="Moving wall" room={source} units={units} edge={edge} change={setEdge} />
        <WallPicker
          title="Fixed wall"
          room={fixed}
          units={units}
          edge={otherEdge}
          change={setOtherEdge}
        />
      </div>
      <div className="sf-match-position">
        <label>
          Line up
          <select value={align} onChange={(e) => setAlign(e.target.value)}>
            <option value="center">Wall centres</option>
            <option value="start">Start of fixed wall</option>
            <option value="end">End of fixed wall</option>
            <option value="door">Matching openings</option>
          </select>
        </label>
        <label>
          Slide along wall ({units})
          <input
            type="number"
            step="any"
            value={align === 'door' ? '0' : offset}
            disabled={align === 'door'}
            onChange={(e) => setOffset(e.target.value)}
          />
        </label>
      </div>
      {error && (
        <p className="sf-scan-error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <button className="sf-link" onClick={cancel}>
          Cancel
        </button>
        <button className="sf-primary" onClick={confirm}>
          <Link2 size={16} />
          Apply match
        </button>
      </footer>
    </div>
  )
}

export default function MergeReview({
  batch,
  kinds = [],
  origin,
  units,
  floor,
  addMergedRooms,
  setError,
  back,
}) {
  const [scans, setScans] = useState(batch.scans)
  const [fields, setFields] = useState(() =>
    scans.map((s, i) => ({
      name: s.name.trim().slice(0, 100) || 'Room ' + (i + 1),
      kind: kinds[i] || 'other',
    })),
  )
  const [active, setActive] = useState(scans.length > 1 ? 1 : 0)
  const [destination, setDestination] = useState(
    floor.rooms.length && scans.length > 1 ? 'level' : 'current',
  )
  const [title, setTitle] = useState('Scanned floor')
  const [includeObjects, furnish] = useState(true)
  const [pins, setPins] = useState({})
  const [alt, setAlt] = useState(0)
  const [confirm, approve] = useState(false)
  const [pairing, pair] = useState(false)
  const [busy, reading] = useState(false)
  const file = useRef()
  const anchors = destination === 'current' ? floor.rooms : noRooms
  const { sharedFrame } = batch
  const reset = () => {
    setAlt(0)
    approve(false)
    setError('')
    pair(false)
  }
  const result = useMemo(() => {
    try {
      return mergeScans(scans, { sharedFrame, anchors, pins, includeObjects })
    } catch (e) {
      return { error: e.message }
    }
  }, [scans, sharedFrame, anchors, pins, includeObjects])
  const plan = result.plans?.[alt] || result.plans?.[0]
  const metadata = (i) => ({
    ...fields[i],
    name: fields[i].name.trim() || 'Room ' + (i + 1),
    color: types[fields[i].kind][1],
  })
  const named = (room, i) => ({ ...room, ...metadata(i) })
  const rows = (result.reports || []).map((report, i) => {
    const original = named(report.room, i)
    const placed = plan.rooms.find((r) => r.id === original.id)
    return {
      index: i,
      original,
      room: placed ? named(placed, i) : null,
      join: plan.joins.find((j) => j.index === i),
      warnings: report.warnings,
    }
  })
  const label = (i) => (i < 0 ? anchors[-i - 1].name : rows[i].original.name)
  const rooms = rows.filter((r) => r.room).map((r) => r.room)
  const inputs = scans.map((s, i) => ({ ...s, name: metadata(i).name }))
  const chosen = rows[active]
  const targets = rows
    .filter((r) => r.room && r.index !== active)
    .concat(anchors.map((room, i) => ({ room, index: -1 - i })))
  const setField = (patch) => setFields(fields.map((f, i) => (i === active ? { ...f, ...patch } : f)))
  const remove = () => {
    if (origin === 'native' && !window.confirm('Remove this room from the unsaved scan?')) return
    setScans(scans.filter((_, i) => i !== active))
    setFields(fields.filter((_, i) => i !== active))
    setActive(Math.min(active, scans.length - 2))
    setPins({})
    reset()
  }
  async function append(list) {
    if (!list.length) return
    reading(true)
    try {
      const data = await readScans(list)
      if (data.sharedFrame)
        throw Error('Open a connected capture separately to preserve its tracked positions.')
      const joined = unpackScans([...scans, ...data.scans])
      setScans(joined.scans)
      setFields([
        ...fields,
        ...data.scans.map((s, i) => ({
          name: s.name.trim().slice(0, 100) || 'Room ' + (scans.length + i + 1),
          kind: 'other',
        })),
      ])
      setActive(scans.length)
      reset()
    } catch (e) {
      setError(e.message)
    } finally {
      reading(false)
    }
  }
  const save = () => {
    download(
      new Blob([JSON.stringify(packScans(inputs, sharedFrame))], { type: 'application/json' }),
      (title.trim() || 'Room scans') + '.sitefold-floor.json',
    )
  }
  const destinationValid = destination === 'current' || !!title.trim()
  const missing = plan?.unplaced.length || 0
  const warn = plan?.joins.filter((j) => j.review) || []
  const canMerge =
    !!plan &&
    !busy &&
    !missing &&
    (!warn.length || confirm) &&
    destinationValid &&
    fields.every((f) => f.name.trim()) &&
    rooms.length > 0
  function apply(pin) {
    const next = { ...pins, [active]: pin }
    try {
      const updated = mergeScans(scans, { sharedFrame, anchors, pins: next, includeObjects })
      if (!updated.joins.some((j) => j.index === active) || updated.unplaced.length > missing)
        return 'These walls could not connect without conflicts. Check the faces, openings and offset.'
    } catch (e) {
      return e.message
    }
    setPins(next)
    reset()
  }
  if (pairing && chosen && targets.length)
    return (
      <MatchWalls
        source={chosen.original}
        targets={targets}
        previous={pins[active] || chosen.join}
        units={units}
        cancel={() => pair(false)}
        apply={apply}
      />
    )
  const status = (row) =>
    !row.room
      ? 'Match needed'
      : row.join
        ? methods[row.join.method] + ' · ' + label(row.join.target)
        : 'Reference room'
  return (
    <div className="sf-merge-review">
      <section className="sf-merge-left">
        <header className="sf-merge-strip">
          <b>
            {origin === 'sample' ? 'Sample scans' : sharedFrame ? 'Connected capture' : 'Room scans'}
          </b>
          <button className="sf-link" onClick={save}>
            <Download size={15} />
            Save scans
          </button>
        </header>
        {result.error ? (
          <p role="alert" className="sf-scan-error">
            {result.error}
          </p>
        ) : (
          <>
            <div className="sf-merge-canvas">
              <MergePreview
                rooms={rooms}
                anchors={anchors}
                selected={chosen?.room?.id}
                units={units}
                joins={plan.joins}
                onSelect={(id) => {
                  const index = rows.findIndex((r) => r.original.id === id)
                  if (index >= 0) setActive(index)
                }}
              />
            </div>
            {result.plans.length > 1 && (
              <div className="sf-merge-options">
                <button
                  className="sf-icon"
                  aria-label="Previous layout"
                  onClick={() => {
                    reset()
                    setAlt((alt - 1 + result.plans.length) % result.plans.length)
                  }}
                >
                  <ChevronLeft size={17} />
                </button>
                <strong>
                  Layout {alt + 1} of {result.plans.length}
                </strong>
                <button
                  className="sf-icon"
                  aria-label="Next layout"
                  onClick={() => {
                    reset()
                    setAlt((alt + 1) % result.plans.length)
                  }}
                >
                  <ChevronRight size={17} />
                </button>
              </div>
            )}
            <div className="sf-scan-metrics">
              <div>
                Placed
                <strong>
                  {rooms.length} / {scans.length}
                </strong>
              </div>
              <div>
                Connections<strong>{plan.joins.length}</strong>
              </div>
              <div>
                Added area
                <strong>
                  {areaText(
                    rooms.reduce((s, r) => s + area(r.points), 0),
                    units,
                  )}
                </strong>
              </div>
            </div>
            <div className="sf-merge-footnote">
              {anchors.length > 0 ? (
                <span>
                  <LockKeyhole size={14} />
                  {anchors.length} existing rooms stay fixed
                </span>
              ) : (
                <span>
                  <MapPin size={14} />
                  First room sets the orientation
                </span>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={includeObjects}
                  onChange={(e) => {
                    furnish(e.target.checked)
                    reset()
                  }}
                />
                Furniture
              </label>
            </div>
          </>
        )}
      </section>
      <section className="sf-merge-right">
        <div className="sf-merge-destination">
          <label>
            Destination
            <select
              value={destination}
              onChange={(e) => {
                setDestination(e.target.value)
                setPins({})
                reset()
              }}
            >
              <option value="current">{floor.name}</option>
              <option value="level">New floor</option>
              <option value="new">New project</option>
            </select>
          </label>
          {destination !== 'current' && (
            <label>
              {destination === 'level' ? 'Floor name' : 'Project name'}
              <input value={title} maxLength={70} onChange={(e) => setTitle(e.target.value)} />
            </label>
          )}
        </div>
        <div className="sf-merge-tools">
          <b>Room scans · {scans.length}</b>
          {Object.keys(pins).length > 0 && (
            <button
              className="sf-link"
              onClick={() => {
                setPins({})
                reset()
              }}
            >
              <RotateCcw size={14} />
              Reset
            </button>
          )}
          {!sharedFrame && scans.length < maxScans && (
            <button className="sf-link" disabled={busy} onClick={() => file.current.click()}>
              <FilePlus2 size={14} />
              Add scans
            </button>
          )}
          <input
            ref={file}
            type="file"
            multiple
            hidden
            accept=".json,application/json"
            onChange={(e) => {
              const files = Array.from(e.target.files)
              e.target.value = ''
              append(files)
            }}
          />
        </div>
        <div className="sf-merge-list">
          {rows.map((row) => {
            const flag = !row.room || row.join?.review
            return (
              <button
                key={row.index}
                aria-pressed={active === row.index}
                onClick={() => setActive(row.index)}
              >
                <span className="sf-merge-number">{row.index + 1}</span>
                <span>
                  <b>{row.original.name}</b>
                  <small>{status(row)}</small>
                </span>
                <em>{areaText(area(row.original.points), units)}</em>
                {flag ? (
                  <TriangleAlert size={16} color="#a75b08" />
                ) : (
                  <CircleCheck size={16} color="#087c68" />
                )}
              </button>
            )
          })}
        </div>
        {chosen && (
          <>
            <div className="sf-merge-room-fields">
              <label>
                Room name
                <input
                  maxLength={100}
                  value={fields[active].name}
                  onChange={(e) => setField({ name: e.target.value })}
                />
              </label>
              <label>
                Room type
                <select
                  value={fields[active].kind}
                  onChange={(e) => setField({ kind: e.target.value })}
                >
                  {Object.entries(types).map(([k, [v]]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {chosen.original.camera && (
              <p className="sf-scan-hint">
                {cameraSource(chosen.original.camera)} · {cameraScale(chosen.original.camera, units)}
              </p>
            )}
            <div className="sf-merge-controls">
              {(active !== 0 || anchors.length > 0) && targets.length > 0 && (
                <button
                  className="sf-link"
                  onClick={() => {
                    setError('')
                    pair(true)
                  }}
                >
                  <Link2 size={15} />
                  Match walls
                </button>
              )}
              {scans.length > 1 && (
                <button className="sf-link" onClick={remove} disabled={busy}>
                  <Trash2 size={14} />
                  Remove room
                </button>
              )}
            </div>
            {chosen.warnings.length > 0 && (
              <div className="sf-scan-warnings">{chosen.warnings.join(' ')}</div>
            )}
            {!!missing ? (
              <button className="sf-merge-issue" onClick={() => setActive(plan.unplaced[0])}>
                <TriangleAlert size={16} />
                <span>
                  Choose matching walls for {label(plan.unplaced[0])} or remove the scan. {missing}{' '}
                  unplaced.
                </span>
              </button>
            ) : warn.length ? (
              <div className="sf-merge-issue">
                <TriangleAlert size={16} />
                <div>
                  {warn.some((w) => w.ambiguous)
                    ? 'More than one placement fits. Compare the layouts before merging.'
                    : 'Check the marked walls and openings for conflicting readings.'}
                  <label>
                    <input
                      type="checkbox"
                      checked={confirm}
                      onChange={(e) => approve(e.target.checked)}
                    />
                    I checked the marked connections
                  </label>
                </div>
              </div>
            ) : scans.length === 1 && !anchors.length ? (
              <p className="sf-scan-hint">
                {sharedFrame
                  ? 'Only one room remains.'
                  : 'Add another scan to align rooms or keep just this room.'}
              </p>
            ) : (
              <p className="sf-scan-hint">
                {plan.joins.reduce((n, j) => n + j.duplicates, 0)} duplicate openings removed. Check
                dimensions and door swings on site.
              </p>
            )}
          </>
        )}
      </section>
      <footer>
        <button className="sf-link" onClick={back} disabled={busy}>
          <ArrowLeft size={15} />
          Back
        </button>
        <button
          disabled={!canMerge}
          className="sf-primary"
          onClick={() => {
            const issue = addMergedRooms(rooms, destination, title.trim())
            if (issue) setError(issue)
          }}
        >
          <Link2 size={16} />
          {scans.length === 1 && !anchors.length ? 'Add room' : 'Merge floor'}
        </button>
      </footer>
    </div>
  )
}
