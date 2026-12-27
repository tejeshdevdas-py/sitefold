import { useMemo, useState } from 'react'
import { ArrowUp, Check, Link2 } from 'lucide-react'
import { area, areaText, dist, factor, lengthText } from './geometry.js'
import { moveWall, wallGroup } from './walls.js'

export function WallPicker({ room, units, select, index }) {
  return (
    <label>
      {index == null ? 'Edit a wall' : 'Selected wall'}
      <select
        value={index ?? ''}
        onChange={(e) => select({ room: room.id, wall: Number(e.target.value) })}
      >
        {index == null && (
          <option value="" disabled>
            Choose a wall
          </option>
        )}
        {room.points.map((a, i) => (
          <option value={i} key={i}>
            Wall {i + 1} · {lengthText(dist(a, room.points[(i + 1) % room.points.length]), units)}
          </option>
        ))}
      </select>
    </label>
  )
}

export function WallEditor({ room, floor, units, modify, select, index }) {
  const [value, setValue] = useState('')
  const [sign, setSign] = useState(1)
  const wall = useMemo(() => wallGroup(floor.rooms, room.id, index), [floor.rooms, room.id, index])
  const amount = Number(value) / factor(units)
  const offset = amount * sign
  const preview = useMemo(() => moveWall(wall, offset), [wall, offset])
  const angle = (Math.atan2(wall.normal.x, -wall.normal.y) * 180) / Math.PI
  const linked = [...wall.linked.keys()].filter((r) => r !== room)
  const proposed = new Map(preview.rooms.map((r) => [r.id, r]))
  const valid = value !== '' && !preview.error && preview.rooms !== floor.rooms
  function submit(e) {
    e.preventDefault()
    if (!valid) return
    modify({ ...floor, rooms: preview.rooms })
    setValue('')
  }
  return (
    <>
      <WallPicker room={room} units={units} select={select} index={index} />
      <form className="sf-wall-form" onSubmit={submit}>
        <div className="sf-wall-direction" role="group" aria-label="Move direction">
          {[1, -1].map((n) => (
            <button type="button" key={n} aria-pressed={sign === n} onClick={() => setSign(n)}>
              <ArrowUp
                size={15}
                style={{ transform: 'rotate(' + (angle + (n === 1 ? 0 : 180)) + 'deg)' }}
              />
              {n === 1 ? 'Outward' : 'Inward'}
            </button>
          ))}
        </div>
        <label className="sf-field">
          Offset
          <span>
            <input
              type="number"
              step="any"
              min="0"
              inputMode="decimal"
              aria-label="Wall offset"
              placeholder="0.00"
              required
              value={value}
              onChange={(e) => {
                const raw = e.target.value
                if (Number(raw) < 0) {
                  setSign(-1)
                  setValue(String(-Number(raw)))
                } else setValue(raw)
              }}
            />
            <em>{units}</em>
          </span>
        </label>
        {preview.error && (
          <div role="alert" className="danger">
            {preview.error}
          </div>
        )}
        <button className="sf-primary" disabled={!valid}>
          <Check size={16} />
          Move wall
        </button>
      </form>
      <div className="sf-insights sf-wall-insights">
        <strong>
          <Link2 size={16} />
          {linked.length ? 'Linked rooms' : 'Room area'}
        </strong>
        {[room, ...linked].map((r) => (
          <div key={r.id}>
            <span>{r.name}</span>
            <b>{areaText(area(proposed.get(r.id).points), units)}</b>
          </div>
        ))}
        {valid && <small>Areas after this move</small>}
      </div>
      <p>
        Drag the highlighted wall or enter an offset.{' '}
        {linked.length > 0 && 'Shared walls move together. '}Doors and windows keep their widths.
      </p>
    </>
  )
}
