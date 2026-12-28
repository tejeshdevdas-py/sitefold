import { useMemo, useState } from 'react'
import { walkBuilding } from './walkBuilding.js'
import { area, areaText, bounds, lengthText } from './geometry.js'
import { Drawing, defaults } from './Drawing.jsx'
import { download } from './storage.js'

export default function WalkBuildingReview({ batch, units, back, accept, setError }) {
  const result = useMemo(() => {
    try {
      return walkBuilding(batch)
    } catch (e) {
      return { error: e.message }
    }
  }, [batch])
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
      {result.error ? (
        <p role="alert" className="sf-scan-error">
          {result.error}
        </p>
      ) : (
        <>
          <p>
            {floors.length} floors · {batch.scans.length} rooms in one coordinate system. Check the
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
                accept(name.trim(), floors)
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
