import { useState, useRef, useMemo } from 'react'
import {
  Camera,
  Layers,
  Lightbulb,
  Ruler,
  Users,
  DraftingCompass,
  Sofa,
  ArrowUpRight,
  Network,
  MessagesSquare,
  Radio,
  Eraser,
} from 'lucide-react'
import LiveStudio from './LiveStudio.jsx'
import FurnitureRemoval from './FurnitureRemoval.jsx'
import AssistantStudio from './AssistantStudio.jsx'
import { buildingLinks, route, linkedData } from './buildingLinks.js'
import { finishes, roomFinish } from './finishes.js'
import { nativeAR, previewAR } from './native.js'
import { arPreview } from './arPreview.js'
import { Modal } from './ui.jsx'
import { Drawing, defaults } from './Drawing.jsx'
import { lengthText, areaText, bounds, uid, freePin, edges, mix, area, wallArea } from './geometry.js'
import { readProject, furniture } from './model.js'
import { compareRoom } from './comparison.js'
import { replace } from './operations.js'
import { photo, download } from './storage.js'
import {
  checkpoint,
  crewStart,
  crewChanges,
  reviewChanges,
  applyChanges,
  compareVisit,
} from './siteVisits.js'
import { solar, sunStudy, accessStudy, cutPlan, inspectImage } from './fieldTools.js'
import { optionsFor, interpret, partitions } from './proposals.js'
import { newLine } from './costing.js'
import './fieldStudio.css'

const tools = [
  ['visits', 'Progress', Layers],
  ['assistant', 'Assistant', MessagesSquare],
  ['live', 'Live scan', Radio],
  ['design', 'Design', Sofa],
  ['removal', 'Furniture removal', Eraser],
  ['light', 'Sunlight', Lightbulb],
  ['access', 'Clearance', Ruler],
  ['stock', 'Cut list', DraftingCompass],
  ['inspect', 'Inspect', Camera],
  ['crew', 'Team', Users],
  ['links', 'Links', Network],
]
const save = (data, name) =>
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), name)
function attempt(fn) {
  try {
    return fn()
  } catch (e) {
    return { error: e.message }
  }
}
function Note({ children }) {
  return (
    <div className="fs-warning" role="alert">
      {children}
    </div>
  )
}
function Metric({ label, children }) {
  return (
    <div>
      <small>{label}</small>
      <strong>{children}</strong>
    </div>
  )
}
function Sheet({ floor, units, other, children, labels = true, numbers, caption }) {
  const b = bounds([floor, other].flatMap((f) => f?.rooms.flatMap((r) => r.points) ?? []))
  const scale = Math.min(520 / Math.max(b.w, 0.01), 360 / Math.max(b.d, 0.01)),
    m = 32 / scale
  return (
    <figure className="fs-sheet">
      <svg
        role="img"
        aria-label={caption || 'Plan preview'}
        viewBox={[b.x - m, b.y - m, b.w + 2 * m, b.d + 2 * m].join(' ')}
      >
        <Drawing
          floor={{ rooms: floor.rooms, dimensions: [] }}
          unit={units}
          scale={scale}
          prefs={{ ...defaults, dimensions: false, labels, notes: false, style: 'finishes' }}
        />
        {children}
        {numbers &&
          edges(numbers.points).map(([a, b], i) => {
            const p = mix(a, b, 0.5)
            return (
              <g key={i} transform={'translate(' + p.x + ' ' + p.y + ') scale(' + 1 / scale + ')'}>
                <circle r="13" fill="#13504b" />
                <text y="5" fontSize="14" fontWeight="650" fill="white" textAnchor="middle">
                  {i + 1}
                </text>
              </g>
            )
          })}
      </svg>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  )
}

function VisitPicker({ visits, value, set, label }) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {visits.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name} · {new Date(v.created).toLocaleDateString()}
          </option>
        ))}
      </select>
    </label>
  )
}

function Changes({ floor, units, commit, run, visit, setVisit }) {
  const [name, rename] = useState(''),
    [tolerance, adjust] = useState(5),
    [seen, observe] = useState(''),
    [external, load] = useState(null)
  const visits = floor.surveys ?? []
  const target = visits.find((v) => v.id === visit) ?? visits.at(-1) ?? floor.baseline
  const observed =
    external?.floors.find((f) => f.id === seen) ?? visits.find((v) => v.id === seen) ?? floor
  const stats = useMemo(
    () => target && attempt(() => compareVisit(target, observed, tolerance / 100)),
    [target, observed, tolerance],
  )
  const colors = { present: '#0b836a', missing: '#bf532f', extra: '#436bc4' }
  return (
    <>
      <div className="fs-view">
        <Sheet
          floor={observed}
          units={units}
          other={target}
          caption={target ? 'Wall comparison · ' + observed.name : 'Current layout · ' + floor.name}
        >
          {stats?.lines &&
            Object.entries(stats.lines).map(([k, lines]) => (
              <g key={k} stroke={colors[k]}>
                {lines.map(([a, b], i) => (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    strokeDasharray={k === 'missing' ? '7 3' : undefined}
                    strokeWidth="4"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>
            ))}
        </Sheet>
        {stats?.lines && (
          <>
            <div className="fs-metrics">
              {Object.keys(colors).map((k, i) => (
                <Metric key={k} label={['Matching', 'Missing', 'Additional'][i]}>
                  <span style={{ color: colors[k] }}>{lengthText(stats[k], units)}</span>
                </Metric>
              ))}
            </div>
            <details>
              <summary>Room and fixture changes · {stats.changes.rooms.length}</summary>
              {stats.changes.rooms.map((c) => (
                <p key={c.id}>
                  <b>{(c.after ?? c.before).name}</b> · {c.changes.join(', ') || 'Details'} ·{' '}
                  {c.items.length} furniture changes · {c.openings.length} opening changes
                </p>
              ))}
              <p>Separate scans can have different room IDs. Use the wall overlay to compare them.</p>
            </details>
          </>
        )}
        {stats?.error && <Note>{stats.error}</Note>}
      </div>
      <div className="fs-controls">
        <h3>Site visits</h3>
        <p>
          Save a dated plan before each survey or renovation. Photos and notes stay on the working plan.
        </p>
        <label>
          Visit name
          <input
            value={name}
            onChange={(e) => rename(e.target.value)}
            placeholder={'Visit ' + (visits.length + 1)}
            maxLength="100"
          />
        </label>
        <button
          className="fs-primary"
          disabled={visits.length >= 24}
          onClick={() =>
            run(() => {
              const value = checkpoint(floor, name.trim() || 'Visit ' + (visits.length + 1))
              commit({ ...floor, surveys: [...visits, value] }, 'Visit saved', false)
              setVisit(value.id)
              rename('')
              observe('')
              load(null)
            })
          }
        >
          Save current layout
        </button>
        {!!visits.length && (
          <VisitPicker visits={visits} value={target.id} set={setVisit} label="Target visit" />
        )}
        {target && (
          <>
            <label>
              Compare with
              <select value={seen} onChange={(e) => observe(e.target.value)}>
                <option value="">Current layout</option>
                {visits.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
                {external?.floors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {external.name} · {f.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="fs-upload">
              Compare a backup
              <input
                type="file"
                accept=".sitefold"
                onChange={(e) => {
                  const file = e.target.files[0]
                  e.target.value = ''
                  if (file)
                    run(async () => {
                      if (file.size > 50000000) throw Error('Choose a project under 50 MB.')
                      const doc = JSON.parse(await file.text())
                      if (doc.sitefold !== 1) throw Error('Choose a Sitefold backup.')
                      const p = readProject(doc.project)
                      load(p)
                      observe(p.floors[0].id)
                    })
                }}
              />
            </label>
            <label>
              Wall tolerance · {tolerance} cm
              <input
                type="range"
                min="0"
                max="30"
                value={tolerance}
                onChange={(e) => adjust(+e.target.value)}
              />
            </label>
            {stats.fraction != null && (
              <>
                <b>{(100 * stats.fraction).toFixed(1)}% of target walls present</b>
                <progress value={stats.fraction} max="1" />
              </>
            )}
            <p>
              Compare aligned floors. Coverage measures plan length only. It cannot certify work
              completed or billable value.
            </p>
            {target.id && (
              <button
                onClick={() => {
                  if (
                    confirm('Remove this saved visit? Shared files based on it will no longer merge.')
                  )
                    run(() => {
                      commit(
                        { ...floor, surveys: visits.filter((v) => v !== target) },
                        'Visit removed',
                        false,
                      )
                      setVisit('')
                    })
                }}
              >
                Remove saved visit
              </button>
            )}
          </>
        )}
      </div>
    </>
  )
}

function RoomDifferences({ change, units }) {
  const { mine, theirs } = change
  const delta = compareRoom(mine, theirs)
  if (!delta) return null
  return (
    <details>
      <summary>
        {[
          ...delta.changes,
          ...(delta.items.length ? [delta.items.length + ' fixture changes'] : []),
          ...(delta.openings.length ? [delta.openings.length + ' opening changes'] : []),
        ].join(' · ')}
      </summary>
      {delta.changes.includes('finish') && mine && theirs && (
        <p>
          {finishes[roomFinish(mine)].name} → {finishes[roomFinish(theirs)].name}
        </p>
      )}
      {delta.items.map(({ id, before, after, changes }) => (
        <p key={id}>
          {furniture[(after ?? before).type][0]} · {changes.join(', ')}
          {after ? ' · ' + lengthText(after.w, units) + ' × ' + lengthText(after.d, units) : ''}
        </p>
      ))}
      {delta.openings.map(({ id, before, after, changes }) => (
        <p key={id}>
          {(after ?? before).type} · {changes.join(', ')} · wall {(after ?? before).edge + 1} ·{' '}
          {lengthText((after ?? before).width, units)}
        </p>
      ))}
      <div className="fs-pair">
        {[mine, theirs].map((r, i) =>
          r ? (
            <Sheet
              key={i}
              floor={{ rooms: [r] }}
              other={{ rooms: [mine, theirs].filter(Boolean) }}
              units={units}
              caption={i ? 'Incoming' : 'Local'}
              labels={false}
            />
          ) : (
            <p key={i}>Absent</p>
          ),
        )}
      </div>
    </details>
  )
}

function Crew({ floor, units, commit, run, visit, setVisit, choose, open }) {
  const [author, rename] = useState(''),
    [review, set] = useState(null),
    [choices, decide] = useState({})
  const visits = floor.surveys ?? []
  const base = visits.find((v) => v.id === visit) ?? visits.at(-1)
  return (
    <>
      <div className="fs-view">
        <Sheet
          floor={floor}
          other={review ? { rooms: review.changes.map((c) => c.theirs || c.old) } : null}
          units={units}
          caption={
            review ? 'Current plan · incoming edits outlined in blue' : 'Current layout · ' + floor.name
          }
        >
          {review?.changes.map((c) => (
            <polygon
              key={c.id}
              points={(c.theirs || c.old).points.map((p) => p.x + ',' + p.y).join(' ')}
              fill={c.theirs ? '#4165ce22' : '#b3524222'}
              stroke={c.theirs ? '#426ed4' : '#c14825'}
              strokeWidth=".065"
            />
          ))}
        </Sheet>
        {review && (
          <>
            <h3>
              {review.author || 'Field team'} · {review.changes.length} updates
            </h3>
            {review.realigned && (
              <p>The original floor moved. Incoming rooms have been aligned to the saved visit.</p>
            )}
            {review.changes.map((c) => (
              <div key={c.id} className="fs-choice">
                <b>
                  {(c.theirs || c.old).name} ·{' '}
                  {!c.theirs ? 'Removal' : !c.old ? 'New room' : 'Room changes'}
                </b>
                <span>
                  {[c.mine, c.theirs]
                    .map((o) =>
                      o
                        ? o.name +
                          ' ' +
                          areaText(area(o.points), units) +
                          ' / ' +
                          lengthText(o.height, units)
                        : 'Absent',
                    )
                    .join(' → ')}
                </span>
                <RoomDifferences change={c} units={units} />
                <select
                  aria-label={'Keep version of ' + (c.theirs || c.old).name}
                  value={choices[c.id] ?? (c.conflict ? '' : 'incoming')}
                  onChange={(e) => decide({ ...choices, [c.id]: e.target.value })}
                >
                  {c.conflict && <option value="">Conflict · choose a version</option>}
                  <option value="local">Keep local</option>
                  <option value="incoming">Use incoming</option>
                </select>
              </div>
            ))}
            {!!review.changes.length && (
              <button
                className="fs-primary"
                onClick={() =>
                  run(() => commit(applyChanges(floor, review, choices), 'Team updates merged'))
                }
              >
                Merge reviewed changes
              </button>
            )}
          </>
        )}
      </div>
      <div className="fs-controls">
        <h3>Work across devices</h3>
        <p>
          Share one saved floor. Each contributor opens the copy through Import backup, adds scans or
          edits rooms and returns a changes file.
        </p>
        {base ? (
          <>
            <VisitPicker visits={visits} value={base.id} set={setVisit} label="Shared starting point" />
            <button onClick={() => run(() => save(crewStart(floor, base), 'Field copy.sitefold'))}>
              Download field copy
            </button>
            <label>
              Contributor
              <input
                value={author}
                onChange={(e) => rename(e.target.value)}
                maxLength="80"
                placeholder="Crew name"
              />
            </label>
            <button
              onClick={() =>
                run(() => save(crewChanges(floor, base, author), 'Room changes.sitefold-changes.json'))
              }
            >
              Export my changes
            </button>
            <label className="fs-upload">
              Open team changes
              <input
                type="file"
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files[0]
                  e.target.value = ''
                  if (file)
                    run(async () => {
                      set(null)
                      decide({})
                      if (file.size > 8_000_000) throw Error('Choose a changes file under 8 MB.')
                      set(reviewChanges(floor, JSON.parse(await file.text())))
                    })
                }}
              />
            </label>
            <p>
              Shares room names, geometry, finishes, furniture and openings. Field copies include plan
              dimensions. Project contacts, private notes and photos are excluded.
            </p>
          </>
        ) : (
          <button className="fs-primary" onClick={() => choose('visits')}>
            Save a starting visit
          </button>
        )}
        <button onClick={() => open('lidar')}>Combine independent scans</button>
      </div>
    </>
  )
}

function Design({ floor, room, project, units, commit, run }) {
  const view = useRef(null)
  const [command, type] = useState(''),
    [budget, limit] = useState(3000),
    [price, rate] = useState(300),
    [offset, step] = useState(20)
  const [choices, set] = useState([]),
    [index, pick] = useState(0)
  const option = choices[index],
    focus = option?.floor.rooms.find((o) => o.id === room.id) ?? room
  const generate = (fn) => {
    set([])
    pick(0)
    run(() => {
      const list = fn()
      if (!list.length)
        throw Error('No shared wall can move by this distance. Check doorways and fixed objects.')
      set(list)
      requestAnimationFrame(() => view.current?.scrollIntoView({ block: 'nearest' }))
    })
  }
  return (
    <>
      <div className="fs-view" ref={view}>
        <Sheet
          floor={option?.floor ?? floor}
          units={units}
          numbers={focus}
          caption={option?.name ?? 'Select an action · ' + room.name}
        />
        {nativeAR && (
          <button
            onClick={() =>
              run(() =>
                previewAR(
                  arPreview(
                    option?.floor ?? floor,
                    room.id,
                    option ? floor : (floor.baseline ?? floor.surveys?.at(-1)),
                  ),
                ),
              )
            }
          >
            Preview in AR
          </button>
        )}
        {choices.length > 1 && (
          <div className="fs-buttons">
            {choices.map((o, i) => (
              <button key={i} aria-pressed={i === index} onClick={() => pick(i)}>
                {o.name}
              </button>
            ))}
          </div>
        )}
        {option && (
          <>
            <div className="fs-metrics">
              <Metric label="Room area">{areaText(area(focus.points), units)}</Metric>
              <Metric label="Furniture">{focus.items.length}</Metric>
              <Metric label={option.cost ? 'Allowance' : 'Ceiling'}>
                {option.cost
                  ? project.estimate.currency + ' ' + option.cost
                  : lengthText(focus.height, units)}
              </Metric>
            </div>
            {option.free != null && (
              <p>
                {areaText(option.free, units)} available for the centre of a 90 cm clearance circle.
              </p>
            )}
            <button
              className="fs-primary"
              onClick={() =>
                run(() => commit(option.floor, 'Design applied. Undo restores the previous layout.'))
              }
            >
              Apply preview
            </button>
          </>
        )}
      </div>
      <div className="fs-controls">
        <h3>Offline design assistant</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            generate(() => [interpret(command, floor, room, budget, price)])
          }}
        >
          <label>
            Describe one change
            <input
              value={command}
              onChange={(e) => {
                type(e.target.value)
                set([])
              }}
              maxLength="240"
              placeholder="Move wall 2 out by 15 cm"
            />
          </label>
          <button className="fs-primary" disabled={!command.trim()}>
            Preview change
          </button>
        </form>
        <div className="fs-buttons">
          {[
            'Use walnut flooring',
            'Set height to 2.8 m',
            'Add a door on wall 1',
            'Clear furniture',
          ].map((t) => (
            <button
              key={t}
              onClick={() => {
                type(t)
                set([])
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <p>
          The local model recognizes a small set of room commands. Check the preview and wall numbers
          before applying.
        </p>
        <h3>Furnishing alternatives</h3>
        <div className="fs-pair">
          <label>
            Budget · {project.estimate.currency}
            <input
              type="number"
              min="0"
              value={budget}
              onChange={(e) => {
                limit(+e.target.value)
                set([])
              }}
            />
          </label>
          <label>
            Per item
            <input
              type="number"
              min="1"
              value={price}
              onChange={(e) => {
                rate(+e.target.value)
                set([])
              }}
            />
          </label>
        </div>
        <button
          onClick={() =>
            generate(() =>
              optionsFor(floor, room, budget, price).map((o, i) => ({
                ...o,
                name: 'Layout ' + (i + 1),
              })),
            )
          }
        >
          Suggest layouts
        </button>
        <p>Uses your per-item allowance. Replaces movable furniture in the selected room.</p>
        <label>
          Move a partition · {offset} cm
          <input
            type="range"
            min="5"
            max="90"
            value={offset}
            onChange={(e) => {
              step(+e.target.value)
              set([])
            }}
          />
        </label>
        <button onClick={() => generate(() => partitions(floor, room, offset / 100))}>
          Compare partition moves
        </button>
      </div>
    </>
  )
}

function Study({ room, floor, units, tab }) {
  const [latitude, lat] = useState(40),
    [hour, time] = useState(12),
    [north, orient] = useState(0),
    [day, date] = useState(172),
    [width, set] = useState(90)
  const light = tab === 'light'
  const s = solar(latitude, day, hour, north)
  const result = useMemo(
    () => attempt(() => (light ? sunStudy(floor, room, s) : accessStudy(room, width / 100))),
    [room, floor, light, latitude, hour, north, day, width],
  )
  const d = result.cells
    ?.map(
      (p) =>
        'M' +
        (p.x - result.step / 2) +
        ' ' +
        (p.y - result.step / 2) +
        'h' +
        result.step +
        'v' +
        result.step +
        'h-' +
        result.step +
        'Z',
    )
    .join('')
  const control = (name, value, action, min, max, unit) => (
    <label>
      {name} · {value}
      {unit}
      <input
        aria-label={name}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => action(+e.target.value)}
      />
    </label>
  )
  return (
    <>
      <div className="fs-view">
        <Sheet
          floor={{ rooms: [room] }}
          units={units}
          labels={false}
          caption={light ? 'Amber · direct sun on the floor' : 'Green · clearance circle fits'}
        >
          <path d={d} fill={light ? '#ffae00' : '#108f78'} fillOpacity=".53" />
        </Sheet>
        {result.error ? (
          <Note>{result.error}</Note>
        ) : (
          <div className="fs-metrics">
            <Metric label={light ? 'Direct sun' : 'Clear centre area'}>
              {areaText(result.area, units)}
            </Metric>
            <Metric label="Share of room">
              {Math.round((100 * result.area) / area(room.points))}%
            </Metric>
            <Metric label={light ? 'Sun altitude' : 'Separate regions'}>
              {light ? Math.round((Math.asin(s.up) * 180) / Math.PI) + '°' : result.islands}
            </Metric>
          </div>
        )}
      </div>
      <div className="fs-controls">
        {light ? (
          <>
            <h3>Daylight study</h3>
            {control('Latitude', latitude, lat, -89, 89, '°')}
            {control('North clockwise from plan up', north, orient, 0, 359, '°')}
            {control(
              'Day of year',
              day,
              date,
              1,
              365,
              ' · ' +
                new Date(Date.UTC(2025, 0, day)).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  timeZone: 'UTC',
                }),
            )}
            {control('Local solar hour', hour, time, 0, 23, ':00')}
            <p>
              {s.up <= 0 ? 'The sun is below the horizon. ' : ''}
              {!room.openings.some((o) => o.type === 'window') ? 'This room has no windows. ' : ''}
              Direct rays through this room’s windows use a 90 cm sill and a 1.2 m opening. Other rooms
              block sunlight. Excludes weather, trees, overhangs and reflected light.
            </p>
          </>
        ) : (
          <>
            <h3>Circulation study</h3>
            {control('Clear diameter', width, set, 40, 200, ' cm')}
            <p>
              The shaded area fits the centre of a circle at this diameter. Furniture and walls block
              it. Rugs are excluded. Separate regions suggest pinch points.
            </p>
            <strong>Doorway widths</strong>
            {room.openings
              .filter((o) => o.type !== 'window')
              .map((o) => (
                <div key={o.id}>
                  Wall {o.edge + 1} · {lengthText(o.width, units)} ·{' '}
                  {o.width < width / 100 ? 'Narrower' : 'Fits width'}
                </div>
              ))}
            <p>
              Approximate floor clearance only. Check door swings, thresholds and usable widths on site.
            </p>
          </>
        )}
      </div>
    </>
  )
}

function Cuts({ room, floor, units, project, commitEstimate }) {
  const [w, setW] = useState(600),
    [h, setH] = useState(400),
    [gap, setGap] = useState(2),
    [rate, setRate] = useState(10),
    [stock, select] = useState(1)
  const result = useMemo(() => attempt(() => cutPlan(room, w / 1000, h / 1000, gap)), [room, w, h, gap])
  const active = Math.min(stock, result.count)
  const exportCsv = () => {
    const rows = result.pieces.map((p) => [p.stock, p.x, p.y, p.w, p.h, p.left, p.top].join(','))
    download(
      new Blob(
        [
          ['Stock,Stock X mm,Stock Y mm,Width mm,Height mm,Floor X mm,Floor Y mm', ...rows].join(
            '\r\n',
          ),
        ],
        { type: 'text/csv' },
      ),
      'Sitefold cuts.csv',
    )
  }
  return (
    <>
      <div className="fs-view">
        {result.error ? (
          <>
            <Sheet floor={{ rooms: [room] }} units={units} />
            <Note>{result.error}</Note>
          </>
        ) : (
          <>
            <figure className="fs-sheet">
              <svg
                viewBox={[-15, -15, result.roomWidth + 30, result.roomHeight + 30].join(' ')}
                aria-label="Flooring layout"
                role="img"
              >
                {result.pieces.map((p, i) => (
                  <rect
                    key={i}
                    x={p.left}
                    y={p.top}
                    width={p.w}
                    height={p.h}
                    stroke="white"
                    vectorEffect="non-scaling-stroke"
                    fill={
                      p.stock === active
                        ? '#128473'
                        : p.h === result.height && p.w === result.width
                          ? '#bad5cd'
                          : '#edc28b'
                    }
                    onClick={() => select(p.stock)}
                  />
                ))}
              </svg>
              <figcaption>Choose a piece to highlight cuts from the same board or tile.</figcaption>
            </figure>
            <div className="fs-metrics">
              <Metric label="Buy">{result.count} units</Metric>
              <Metric label="Pieces">{result.pieces.length}</Metric>
              <Metric label="Waste">{(100 * result.waste).toFixed(1)}%</Metric>
            </div>
            <label>
              Stock {active} of {result.count} · {result.width} × {result.height} mm
              <input
                type="range"
                min="1"
                max={result.count}
                value={active}
                onChange={(e) => select(+e.target.value)}
              />
            </label>
            <div className="fs-stock">
              <svg
                viewBox={'0 0 ' + result.width + ' ' + result.height}
                role="img"
                aria-label="Selected stock cuts"
              >
                <rect width={result.width} height={result.height} fill="#f3d9b3" />
                {result.pieces
                  .filter((p) => p.stock === active)
                  .map((p, i) => (
                    <rect
                      key={i}
                      {...{ x: p.x, y: p.y, width: p.w, height: p.h }}
                      stroke="white"
                      fill="#148070"
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
              </svg>
              <div>
                {result.pieces
                  .filter((p) => p.stock === active)
                  .map((p, i) => (
                    <p key={i}>
                      {p.w} × {p.h} mm
                    </p>
                  ))}
              </div>
            </div>
          </>
        )}
      </div>
      <div className="fs-controls">
        <h3>Tile or board stock</h3>
        <div className="fs-pair">
          {[
            ['Width · mm', w, setW],
            ['Length · mm', h, setH],
            ['Saw cut · mm', gap, setGap],
            ['Unit price', rate, setRate],
          ].map(([label, v, set]) => (
            <label key={label}>
              {label}
              <input type="number" min="0" value={v} onChange={(e) => set(+e.target.value)} />
            </label>
          ))}
        </div>
        <p>
          Compares eight straight layouts, including rotated stock and balanced edges. Reuses
          rectangular offcuts with your saw width. Ignores grout, breakage and stagger rules.
        </p>
        {!result.error && (
          <>
            <button onClick={exportCsv}>Export cutting list</button>
            <button
              className="fs-primary"
              disabled={
                !Number.isFinite(rate) || rate < 0 || rate > 1e7 || project.estimate.items.length >= 500
              }
              onClick={() =>
                commitEstimate({
                  ...newLine({
                    title: room.name.slice(0, 70) + ' · ' + w + ' × ' + h + ' mm stock',
                    rule: 'manual',
                  }),
                  scope: 'room:' + room.id,
                  quantity: result.count,
                  rate,
                })
              }
            >
              Add {project.estimate.currency} {(rate * result.count).toFixed(2)} to estimate
            </button>
            <p>Creates a fixed quantity before taxes. Check for existing flooring lines.</p>
          </>
        )}
        <h3>Measured quantities</h3>
        <div>Floor · {areaText(area(room.points), units)}</div>
        <div>Net walls · {areaText(wallArea(room, floor), units)}</div>
        <div>Ceiling footprint · {areaText(area(room.points), units)}</div>
      </div>
    </>
  )
}

function Inspection({ room, floor, units, commit, run }) {
  const [shot, set] = useState(null),
    [chosen, pick] = useState(null),
    [text, write] = useState(''),
    [busy, wait] = useState(false)
  const analyze = async (file) => {
    wait(true)
    try {
      const src = await photo(file)
      const img = new Image()
      img.src = src
      await img.decode()
      const canvas = document.createElement('canvas'),
        s = Math.min(1, 768 / Math.max(img.width, img.height))
      const w = (canvas.width = Math.max(16, Math.round(img.width * s))),
        h = (canvas.height = Math.max(16, Math.round(img.height * s)))
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, w, h)
      const flags = inspectImage(ctx.getImageData(0, 0, w, h))
      set({ src, w, h, flags })
      pick(null)
      write('')
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <div className="fs-view">
        {shot ? (
          <figure className="fs-sheet">
            <svg viewBox={'0 0 ' + shot.w + ' ' + shot.h} aria-label="Inspection photograph" role="img">
              <image href={shot.src} width={shot.w} height={shot.h} />
              {shot.flags.map((f, i) => (
                <g key={i} onClick={() => pick(i)}>
                  <rect
                    x={f.x - 3}
                    y={f.y - 3}
                    width={f.w + 6}
                    height={f.h + 6}
                    fill="transparent"
                    stroke={chosen === i ? '#62ffd8' : '#ffb544'}
                    strokeWidth={3}
                    vectorEffect="non-scaling-stroke"
                  />
                  <circle cx={f.x + 7} cy={f.y + 7} r="12" fill="#182e33" />
                  <text x={f.x + 7} y={f.y + 12} fill="white" textAnchor="middle" fontSize="13">
                    {i + 1}
                  </text>
                </g>
              ))}
            </svg>
            <figcaption>
              {shot.flags.length
                ? shot.flags.length + ' visual candidates · verify in person'
                : 'No strong pattern found. Review the photo manually.'}
            </figcaption>
          </figure>
        ) : (
          <Sheet floor={{ rooms: [room] }} caption="Select a site photo to inspect" units={units} />
        )}
        <div className="fs-buttons">
          {shot?.flags.map((f, i) => (
            <button key={i} aria-pressed={i === chosen} onClick={() => pick(i)}>
              {i + 1} · {f.kind}
            </button>
          ))}
        </div>
      </div>
      <div className="fs-controls">
        <h3>Photo inspection</h3>
        <p>
          Flags narrow dark lines and warm patches for review. Patterns may be trim, shadows, surface
          marks or potential cracks and stains.
        </p>
        <label className="fs-upload">
          {busy ? 'Analyzing…' : 'Choose a photo'}
          <input
            type="file"
            accept="image/*"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files[0]
              e.target.value = ''
              if (f) run(() => analyze(f))
            }}
          />
        </label>
        {shot && (
          <>
            <label>
              Observation
              <textarea
                value={text}
                onChange={(e) => write(e.target.value)}
                rows="4"
                maxLength="4500"
              />
            </label>
            <button
              className="fs-primary"
              disabled={busy || (!text.trim() && chosen == null) || room.notes.length >= 300}
              onClick={() =>
                run(() => {
                  const f = shot.flags[chosen]
                  const where = f
                    ? 'Check ' +
                      f.kind.toLowerCase() +
                      ' near ' +
                      Math.round(((f.x + f.w / 2) * 100) / shot.w) +
                      '% across, ' +
                      Math.round(((f.y + f.h / 2) * 100) / shot.h) +
                      '% down the image. '
                    : ''
                  const note = {
                    id: uid(),
                    ...freePin(room),
                    title: f ? 'Review · ' + f.kind : 'Site observation',
                    text: where + text.trim(),
                    status: 'Open',
                    photo: shot.src,
                  }
                  commit(
                    {
                      ...floor,
                      rooms: replace(floor.rooms, { ...room, notes: [...room.notes, note] }),
                    },
                    'Added to Field notes',
                  )
                })
              }
            >
              Save observation and photo
            </button>
          </>
        )}
        <p>
          Only saved observations enter Field notes and project backups. Review the room pin and adjust
          it on the plan. This tool cannot diagnose defects or assess structural safety.
        </p>
      </div>
    </>
  )
}

function Links({ project, floor, room, units, choose, setVisit, jump, commit, run }) {
  const nodes = useMemo(() => buildingLinks(project.floors), [project.floors])
  const [target, set] = useState(''),
    [min, width] = useState(0),
    [rise, edit] = useState(floor.rise ?? '')
  const node = nodes.get(room.id)
  const steps = route(nodes, room.id, target, min / 100)
  const path = new Set(steps.map((s) => s.id))
  const { photos, lines, visits } = linkedData(project, node)
  const label = (id) => nodes.get(id).floor.name + ' · ' + nodes.get(id).room.name
  const following = project.floors[project.floors.indexOf(floor) + 1]
  const show = (id) => jump(nodes.get(id).floor.id, id)
  return (
    <>
      <div className="fs-view">
        <Sheet floor={floor} units={units} caption="Selected room in green · route in blue">
          {floor.rooms
            .filter((o) => o === room || path.has(o.id))
            .map((o) => (
              <polygon
                key={o.id}
                points={o.points.map((p) => p.x + ',' + p.y).join(' ')}
                strokeWidth=".055"
                stroke={o === room ? '#06836b' : '#426ed4'}
                fill={o === room ? '#06836b22' : '#426ed422'}
              />
            ))}
        </Sheet>
        <div className="fs-metrics">
          <Metric label="Floor finish">{finishes[roomFinish(room)].name}</Metric>
          <Metric label="Fixtures">{room.items.length}</Metric>
          <Metric label="Note photos">{photos}</Metric>
        </div>
        <h3>Connected rooms</h3>
        {node.links.length === 0 && <p>No shared walls or matched stairs.</p>}
        <div className="fs-buttons">
          {node.links.map((link, i) => (
            <button onClick={() => show(link.id)} key={i}>
              {label(link.id)} · {link.type} · {lengthText(link.width, units)}
            </button>
          ))}
        </div>
      </div>
      <div className="fs-controls">
        <h3>Find a route</h3>
        <label>
          Destination
          <select value={target} onChange={(e) => set(e.target.value)}>
            <option value="">Choose a room</option>
            {[...nodes.keys()]
              .filter((id) => id !== room.id)
              .map((id) => (
                <option key={id} value={id}>
                  {label(id)}
                </option>
              ))}
          </select>
        </label>
        <label>
          Minimum opening · {min} cm
          <input
            type="range"
            min="0"
            max="160"
            step="5"
            value={min}
            onChange={(e) => width(+e.target.value)}
          />
        </label>
        {target &&
          (!steps.length ? (
            <Note>No route found through recorded openings.</Note>
          ) : (
            steps.map((s) => (
              <button key={s.id} onClick={() => show(s.id)}>
                {label(s.id)}
                {s.type ? ' → ' + s.type + ' · ' + lengthText(s.width, units) : ''}
              </button>
            ))
          ))}
        <p>
          Fewest room changes through doors, passages and paired stairs. Check obstacles and steps on
          site.
        </p>
        <h3>Linked records</h3>
        <details>
          <summary>Field notes · {room.notes.length}</summary>
          {room.notes.map((n) => (
            <p key={n.id}>
              {n.title} · {n.status} · {n.text}
            </p>
          ))}
        </details>
        <details>
          <summary>Related estimate lines · {lines.length}</summary>
          {lines.map((l) => (
            <p key={l.id}>
              {l.title} · {l.scope.split(':')[0]}
            </p>
          ))}
        </details>
        <details>
          <summary>Visits · {visits.length}</summary>
          {visits.map((v) => (
            <button
              key={v.id}
              onClick={() => {
                setVisit(v.id)
                choose('visits')
              }}
            >
              {v.name}
            </button>
          ))}
        </details>
        {following && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              run(() => {
                const next = { ...floor }
                if (rise === '') delete next.rise
                else next.rise = Number(rise)
                commit(next, 'Floor spacing updated')
              })
            }}
          >
            <label>
              Rise to {following.name} · m
              <input
                type="number"
                step="any"
                min="1.8"
                max="7"
                placeholder="Use ceiling height"
                value={rise}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button>Update floor spacing</button>
          </form>
        )}
      </div>
    </>
  )
}

export default function FieldStudio({
  live,
  onReview,
  project,
  floor,
  units,
  close,
  open,
  apply,
  jump,
  initial,
  selected,
}) {
  const [tab, go] = useState(initial || 'visits'),
    [roomId, select] = useState(selected),
    [error, fail] = useState(''),
    [visit, setVisit] = useState('')
  const room = floor.rooms.find((o) => o.id === roomId) ?? floor.rooms[0]
  const perRoom = !['crew', 'visits', 'live'].includes(tab)
  const requiresRoom = perRoom && !['assistant', 'removal'].includes(tab)
  const choose = (id) => {
    fail('')
    go(id)
  }
  async function run(fn) {
    fail('')
    try {
      await fn()
    } catch (e) {
      fail(e.message || 'Unable to complete that action.')
    }
  }
  function commitFloors(floors, message, done = true) {
    readProject({ ...project, floors })
    apply({ floors }, message, done)
  }
  function commit(next, message, done = true) {
    commitFloors(replace(project.floors, next), message, done)
  }
  const commitEstimate = (line, message = 'Stock added to the estimate', done = true) =>
    run(() =>
      apply(
        { estimate: { ...project.estimate, items: [...project.estimate.items, line] } },
        message,
        done,
      ),
    )
  const Component = {
    live: LiveStudio,
    assistant: AssistantStudio,
    removal: FurnitureRemoval,
    visits: Changes,
    design: Design,
    light: Study,
    access: Study,
    stock: Cuts,
    crew: Crew,
    inspect: Inspection,
    links: Links,
  }[tab]
  return (
    <Modal title="Project studio" close={close} wide>
      <div className="fs-studio">
        <nav aria-label="Studio tools">
          {tools.map(([id, label, Icon]) => (
            <button key={id} aria-pressed={tab === id} onClick={() => choose(id)}>
              <Icon size={16} />
              {label}
            </button>
          ))}
        </nav>
        <div className="fs-level">
          <span>{floor.name}</span>
          {perRoom && room && (
            <select
              aria-label="Study room"
              value={room.id}
              onChange={(e) => {
                fail('')
                select(e.target.value)
              }}
            >
              {floor.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          {room && (
            <button onClick={() => open('validate', room.id)}>
              Verify <ArrowUpRight size={15} />
            </button>
          )}
          {room && (
            <button onClick={() => open('forms', room.id)}>
              Forms <ArrowUpRight size={15} />
            </button>
          )}
          <button onClick={() => open('sheets')}>
            Drawings <ArrowUpRight size={15} />
          </button>
          <button onClick={() => open('twin')}>
            Digital twin <ArrowUpRight size={15} />
          </button>
        </div>
        {error && <Note>{error}</Note>}
        {requiresRoom && !room ? (
          <div className="fs-empty">
            <h3>Add a room first</h3>
            <button className="fs-primary" onClick={() => open('lidar')}>
              Open room capture
            </button>
          </div>
        ) : (
          <div className="fs-grid">
            <Component
              key={tab + (perRoom ? room?.id : '')}
              {...{
                live,
                onReview,
                floor,
                units,
                room,
                project,
                tab,
                commit,
                commitFloors,
                run,
                visit,
                setVisit,
                open,
                choose,
                commitEstimate,
                jump,
              }}
            />
          </div>
        )}
      </div>
    </Modal>
  )
}
