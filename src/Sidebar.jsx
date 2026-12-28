import { useState } from 'react'
import {
  Sofa,
  CookingPot,
  BedDouble,
  Bath,
  Monitor,
  DoorOpen,
  Utensils,
  WashingMachine,
  Trees,
  Square,
  Layers,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  ArrowRightLeft,
  Check,
  Move,
  ListChecks,
  ChevronDown,
  Plus,
  Pencil,
  Trash2,
  ScanLine,
  Scan,
  ArrowLeft,
  RotateCw,
  Copy,
  Camera,
  Focus,
  Ruler,
} from 'lucide-react'
import { Icon, Menu, Choice, Field } from './ui.jsx'
import { types, furniture } from './model.js'
import { captureLabel } from './native.js'
import { cameraScale, cameraSource } from './cameraRoom.js'
import { fitsObject } from './lidar.js'
import { area, areaText, bounds, wallArea, lengthText, perimeter, dist } from './geometry.js'
import { scaleRoom, replace } from './operations.js'
import { WallEditor, WallPicker } from './WallEditor.jsx'
import { FinishPicker } from './Surfaces.jsx'
const icons = {
  living: Sofa,
  kitchen: CookingPot,
  bedroom: BedDouble,
  bathroom: Bath,
  office: Monitor,
  hall: DoorOpen,
  dining: Utensils,
  laundry: WashingMachine,
  balcony: Trees,
  other: Square,
}
export function FloorMenu({ project, floor, switchFloor, open, removeFloor, placeFloor }) {
  const [shown, show] = useState(false)
  const call = (f) => () => {
    show(false)
    f()
  }
  return (
    <div className="sf-floor">
      <button onClick={() => show(!shown)}>
        <Layers size={18} />
        <span>{floor.name}</span>
        <ChevronDown size={16} />
      </button>
      {shown && (
        <Menu close={() => show(false)}>
          {project.floors.map((f) => (
            <Choice
              key={f.id}
              active={f === floor}
              icon={Layers}
              onClick={call(() => switchFloor(f.id))}
            >
              {f.name}
            </Choice>
          ))}
          <hr />
          <Choice icon={Plus} onClick={call(() => open('floor'))}>
            New floor
          </Choice>
          <Choice icon={Pencil} onClick={call(() => open('renameFloor'))}>
            Rename floor
          </Choice>
          <Choice
            icon={Copy}
            disabled={project.floors.length >= 50}
            onClick={call(() => open('copyFloor'))}
          >
            Duplicate floor
          </Choice>
          <Choice icon={ArrowUpRight} onClick={call(() => open('stairs'))}>
            Align by stairs
          </Choice>
          {project.floors.length > 1 && (
            <>
              <Choice
                icon={Move}
                disabled={
                  !floor.rooms.length || !project.floors.some((f) => f !== floor && f.rooms.length)
                }
                onClick={call(() => open('align'))}
              >
                Align floors
              </Choice>
              <Choice
                icon={ArrowUp}
                disabled={floor === project.floors.at(-1)}
                onClick={call(() => placeFloor(1))}
              >
                Move up one level
              </Choice>
              <Choice
                icon={ArrowDown}
                disabled={floor === project.floors[0]}
                onClick={call(() => placeFloor(-1))}
              >
                Move down one level
              </Choice>
            </>
          )}
          {project.floors.length > 1 && (
            <Choice icon={Trash2} danger onClick={call(removeFloor)}>
              Delete floor
            </Choice>
          )}
        </Menu>
      )}
    </div>
  )
}
export function Sidebar(props) {
  const {
    floor,
    focusRoom,
    units,
    setUnits,
    open,
    addRoom,
    select,
    sel,
    modify,
    remove,
    editNote,
    saveRoom,
    duplicate,
    request,
  } = props
  const rooms = floor.rooms,
    r = rooms.find((a) => a.id === sel.room),
    item = r?.items.find((i) => i.id === sel.item),
    stairs = item?.type === 'stairs',
    o = r?.openings.find((i) => i.id === sel.opening),
    dim = floor.dimensions.find((d) => d.id === sel.dim)
  const total = rooms.reduce((s, r) => s + area(r.points), 0)
  const box = r && bounds(r.points)
  const change = (part) => saveRoom({ ...r, ...part })
  const obj = (part) => change({ items: replace(r.items, { ...item, ...part }) })
  const door = (part) => change({ openings: replace(r.openings, { ...o, ...part }) })
  const wall = r && sel.wall != null
  const sub = item || o || wall
  const back = () => select(sub ? { room: r.id } : {})
  return (
    <aside className="sf-sidebar">
      <div className="sf-side-top">
        <FloorMenu {...props} />
        <Icon title="Add floor" icon={Plus} onClick={() => open('floor')} />
      </div>
      {!r && !dim ? (
        <>
          <div className="sf-list-title">
            <h3>
              Rooms <span>{rooms.length}</span>
            </h3>
            <button className="sf-link" onClick={() => addRoom()}>
              <Plus size={16} /> Add room
            </button>
          </div>
          <div className="sf-room-list">
            {rooms.map((a) => {
              const I = icons[a.kind]
              return (
                <button key={a.id} onClick={() => select({ room: a.id })}>
                  <span style={{ background: a.color }}>
                    <I size={17} />
                  </span>
                  <strong>{a.name}</strong>
                  <em>{areaText(area(a.points), units)}</em>
                </button>
              )
            })}
            {!rooms.length && <p>No rooms on this floor yet.</p>}
          </div>
          <div className="sf-area-summary">
            <div>
              <span>Total area</span>
              <strong>{areaText(total, units)}</strong>
            </div>
            {!!total && (
              <div className="sf-area-bar">
                {rooms.map((r) => (
                  <i
                    key={r.id}
                    style={{ width: (area(r.points) * 100) / total + '%', background: r.color }}
                  />
                ))}
              </div>
            )}
          </div>
          <div className="sf-side-end">
            <button className="sf-secondary" onClick={() => open('walk')}>
              <Ruler size={17} />
              Measure walls
            </button>
            <button className="sf-secondary" onClick={() => open('capture')}>
              <ScanLine size={17} />
              Scan or trace plan
            </button>
            <button className="sf-secondary" onClick={() => open('lidar')}>
              <Scan size={17} />
              {captureLabel}
            </button>
            <div>
              <button className="sf-link sf-review-link" onClick={() => open('review')}>
                <ListChecks size={17} />
                Plan review
              </button>
              <div className="sf-units">
                {['m', 'ft'].map((u) => (
                  <button key={u} className={units === u ? 'active' : ''} onClick={() => setUnits(u)}>
                    {u}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="sf-inspector" key={sel.item || sel.opening || sel.room || sel.dim}>
          <button className="sf-link" onClick={back}>
            <ArrowLeft size={16} />
            {sub ? r.name : 'All rooms'}
          </button>
          <div className="sf-detail-heading">
            <h2>
              {item
                ? furniture[item.type][0]
                : o
                  ? o.type
                  : dim
                    ? 'Measurement'
                    : wall
                      ? 'Move wall'
                      : 'Room details'}
            </h2>
            {r && <Icon icon={Focus} title="Focus on room" onClick={() => focusRoom(r.id)} />}
          </div>
          {wall ? (
            <WallEditor
              key={sel.wall}
              room={r}
              floor={floor}
              units={units}
              modify={modify}
              select={select}
              index={sel.wall}
            />
          ) : dim ? (
            <p>{lengthText(dist(dim.a, dim.b), units)}</p>
          ) : item ? (
            <>
              {stairs && (
                <label>
                  Stair connection
                  <select
                    value={item.stairRole ?? 'both'}
                    onChange={(e) => obj({ stairRole: e.target.value })}
                  >
                    <option value="both">Above and below</option>
                    <option value="up">To floor above</option>
                    <option value="down">From floor below</option>
                  </select>
                </label>
              )}
              <div className="sf-pair">
                <Field
                  label={stairs ? 'Run' : 'Width'}
                  unit={units}
                  value={item.w}
                  onChange={(w) => obj({ w })}
                />
                <Field
                  label={stairs ? 'Width' : 'Depth'}
                  unit={units}
                  value={item.d}
                  onChange={(d) => obj({ d })}
                />
              </div>
              <div style={stairs ? { display: 'flex', alignItems: 'center', gap: 12 } : undefined}>
                <Field
                  label="Rotation"
                  unit="deg"
                  value={item.angle}
                  min={-360}
                  max={360}
                  onChange={(angle) => obj({ angle })}
                />
                {stairs && (
                  <svg
                    width="60"
                    height="60"
                    viewBox="-30 -30 60 60"
                    style={{ flex: 'none' }}
                    role="img"
                    aria-label={'Ascent at ' + Math.round(item.angle) + ' degrees clockwise from right'}
                  >
                    <circle r="29" fill="#f3f6f5" stroke="#d6dddf" />
                    <path d="M0 -29v5M29 0h-5M0 29v-5M-29 0h5" stroke="#879b99" />
                    <g
                      transform={'rotate(' + item.angle + ')'}
                      fill={item.stairUncertain ? '#af5615' : '#05755e'}
                    >
                      <circle cx="-16" r="3.5" />
                      <path d="M-16 -2H8V-8L21 0L8 8V2H-16Z" />
                    </g>
                  </svg>
                )}
              </div>
              <button className="sf-secondary" onClick={() => obj({ angle: (item.angle + 90) % 360 })}>
                <RotateCw size={17} />
                Rotate 90°
              </button>
              {stairs ? (
                <>
                  <button
                    className="sf-secondary"
                    onClick={() => obj({ angle: (item.angle + 180) % 360 })}
                  >
                    <ArrowRightLeft size={17} />
                    Reverse arrow
                  </button>
                  <p>
                    {item.stairUncertain && 'Check the scanned direction. '}
                    Drag the marker to the centre of the flight. Point the arrow upstairs on both
                    floors.
                  </p>
                  {!fitsObject(item, r.points) && (
                    <p role="alert">
                      This staircase crosses a wall. Move or resize it to fit the room.
                    </p>
                  )}
                  {item.stairUncertain && (
                    <button className="sf-primary" onClick={() => obj({ stairUncertain: false })}>
                      <Check size={17} /> Confirm ascent
                    </button>
                  )}
                  <button className="sf-link" onClick={() => open('stairs')}>
                    <ArrowUpRight size={17} /> Align by stairs
                  </button>
                </>
              ) : (
                <p>Drag on the plan to reposition.</p>
              )}
            </>
          ) : o ? (
            <>
              <label>
                Opening
                <select value={o.type} onChange={(e) => door({ type: e.target.value })}>
                  <option value="door">Door</option>
                  <option value="window">Window</option>
                  <option value="passage">Open passage</option>
                </select>
              </label>
              <Field
                label="Width"
                unit={units}
                value={o.width}
                min={0.15}
                onChange={(width) => door({ width })}
              />
              {o.type === 'door' && (
                <button className="sf-secondary" onClick={() => door({ flip: !o.flip })}>
                  <RotateCw size={16} />
                  Flip hinge
                </button>
              )}
              <p>Drag along a wall to move this opening.</p>
            </>
          ) : (
            <>
              <Field label="Name" value={r.name} onChange={(name) => change({ name })} />
              <label>
                Room type
                <select
                  value={r.kind}
                  onChange={(e) => change({ kind: e.target.value, color: types[e.target.value][1] })}
                >
                  {Object.entries(types).map(([k, [n]]) => (
                    <option key={k} value={k}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <div className="sf-pair">
                <Field
                  label="Width"
                  unit={units}
                  value={box.w}
                  onChange={(w) => saveRoom(scaleRoom(r, w, box.d))}
                />
                <Field
                  label="Depth"
                  unit={units}
                  value={box.d}
                  onChange={(d) => saveRoom(scaleRoom(r, box.w, d))}
                />
              </div>
              <Field
                label="Ceiling height"
                unit={units}
                value={r.height}
                max={100}
                onChange={(height) => change({ height })}
              />
              {r.camera && (
                <p>
                  {cameraSource(r.camera)} · {cameraScale(r.camera, units)}.
                  {!r.camera.heightMeasured && ' The original scan used a default ceiling height.'}
                  {r.camera.heightEntered && ' The ceiling height was entered by hand.'}
                </p>
              )}
              <WallPicker room={r} units={units} select={select} />
              <FinishPicker room={r} change={change} />
              <div className="sf-insights">
                {[
                  ['Floor', areaText(area(r.points), units)],
                  ['Perimeter', lengthText(perimeter(r.points), units)],
                  ['Net walls', areaText(wallArea(r, floor), units)],
                ].map(([k, v]) => (
                  <div key={k}>
                    {k}
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              <button className="sf-secondary" onClick={() => editNote(r, {})}>
                <Camera size={16} />
                Add field note
              </button>
              <button className="sf-secondary" onClick={() => duplicate(r)}>
                <Copy size={16} />
                Duplicate room
              </button>
              <p>
                Drag a wall or corner to reshape. Drag the room or its label to move it. Width and depth
                scale the entire outline.
              </p>
            </>
          )}
          {!wall && (
            <button className="sf-link danger" onClick={remove}>
              <Trash2 size={16} />
              Delete {item ? 'item' : o ? o.type : dim ? 'measurement' : 'room'}
            </button>
          )}
        </div>
      )}
    </aside>
  )
}
