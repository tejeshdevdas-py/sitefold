import { useMemo, useState } from 'react'
import { walkBuilding } from './walkBuilding.js'
import { area, areaText, bounds, lengthText } from './geometry.js'
import { Drawing, defaults } from './Drawing.jsx'
import { download } from './storage.js'

export default function WalkBuildingReview({ batch, units, back, accept, setError }) {
  const [omitted, exclude] = useState([])
  const scans = useMemo(() => batch.scans.filter((_, i) => !omitted.includes(i)), [batch, omitted])
  const result = useMemo(() => {
    try {
      return walkBuilding({ ...batch, scans })
    } catch (e) {
      return { error: e.message }
    }
  }, [batch, scans])
  const [checked, check] = useState(false),
    [name, rename] = useState('Building survey')
  const { floors } = result
  const b = floors && bounds(floors.flatMap((f) => f.rooms.flatMap((r) => r.points)))
  const scale = b && Math.min(325 / b.w, 205 / b.d)
  const save = () =>
    download(
      new Blob([JSON.stringify(batch)], { type: 'application/json' }),
      'Building.sitefold-lidar.json',
    )
  return (
    <div className="sf-scan-intro">
      <h3>Connected building walk</h3>
      <button className="sf-secondary" onClick={save}>
        Save original capture
      </button>
      <details className="sf-walk-list">
        <summary>
          Review individual rooms · {scans.length} of {batch.scans.length} selected
        </summary>
        <p>Keep at least one room per level. Save any excluded room separately to add it back later.</p>
        {batch.scans.map(({ storey, elevation, ...room }, i) => {
          const onlyRoom = scans.filter((s) => s.storey === storey).length === 1 && !omitted.includes(i)
          return (
            <div key={i}>
              <label>
                <input
                  type="checkbox"
                  checked={!omitted.includes(i)}
                  disabled={onlyRoom}
                  onChange={(e) => {
                    check(false)
                    exclude(e.target.checked ? omitted.filter((j) => j !== i) : [...omitted, i])
                  }}
                />{' '}
                Level {storey + 1} · {room.name}
              </label>
              <button
                type="button"
                className="sf-secondary"
                onClick={() =>
                  download(
                    new Blob([JSON.stringify(room)], { type: 'application/json' }),
                    'Room-' + (i + 1) + '.sitefold-room.json',
                  )
                }
              >
                Save room
              </button>
            </div>
          )
        })}
      </details>
      {result.error ? (
        <p role="alert" className="sf-scan-error">
          {result.error}
        </p>
      ) : (
        <>
          <p>
            {floors.length} floors · {scans.length} selected rooms in one coordinate system. Check the
            floor spacing and alignment. The original project stays in Projects.
          </p>
          {floors.map((f) => (
            <figure key={f.id} style={{ width: '100%', margin: '12px 0' }}>
              <svg
                className="sf-scan-plan"
                viewBox={[b.x - 0.6, b.y - 0.6, b.w + 1.2, b.d + 1.2].join(' ')}
                role="img"
                aria-label={f.name}
              >
                <Drawing
                  floor={f}
                  scale={scale}
                  unit={units}
                  prefs={{ ...defaults, dimensions: false, style: 'finishes' }}
                />
              </svg>
              <figcaption>
                {f.name} ·{' '}
                {areaText(
                  f.rooms.reduce((sum, r) => sum + area(r.points), 0),
                  units,
                )}
                {f.rise ? ' · ' + lengthText(f.rise, units) + ' to next floor' : ''}
              </figcaption>
            </figure>
          ))}
          {result.warnings.map((x) => (
            <p key={x} className="sf-scan-error">
              {x}
            </p>
          ))}
          <label>
            New project name
            <input value={name} onChange={(e) => rename(e.target.value)} maxLength="100" />
          </label>
          <label>
            <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} /> I
            checked all levels and the shared walls
          </label>
          <button
            className="sf-primary"
            disabled={!checked || !name.trim()}
            onClick={() => {
              try {
                accept(name.trim(), floors, { ...batch, scans })
              } catch (e) {
                setError(e.message)
              }
            }}
          >
            Open building in 3D
          </button>
        </>
      )}
      <button type="button" className="sf-secondary" onClick={back}>
        Back
      </button>
    </div>
  )
}
