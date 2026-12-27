import { useMemo, useRef, useState } from 'react'
import {
  Scan,
  FileUp,
  Download,
  CornerDownRight,
  ArrowLeft,
  ChevronRight,
  TriangleAlert,
  Plus,
} from 'lucide-react'
import { Modal } from './ui.jsx'
import { types } from './model.js'
import { nativeScanner, scanRoom } from './native.js'
import { area, areaText, bounds, lengthText, perimeter, edges, dist } from './geometry.js'
import { Drawing, defaults } from './Drawing.jsx'
import { download } from './storage.js'
import { parseLidar } from './lidar.js'
import { sampleScan } from './sampleScan.js'
import './lidar.css'

function Preview({ room, units, markers }) {
  const box = bounds(room.points)
  const scale = Math.min(350 / box.w, 237 / box.d)
  const margin = 47 / scale + 0.1
  const viewBox = [box.x - margin, box.y - margin, box.w + 2 * margin, box.d + 2 * margin].join(' ')
  return (
    <svg className="sf-scan-plan" viewBox={viewBox} role="img" aria-label="Measured room preview">
      <Drawing
        scale={scale}
        unit={units}
        floor={{ rooms: [room], dimensions: [] }}
        prefs={{ ...defaults, style: 'finishes', labels: false }}
      />
      {markers.map(({ x, y, label }, i) => (
        <g key={i} transform={'translate(' + x + ' ' + y + ') scale(' + 1 / scale + ')'}>
          <title>{label} · low confidence</title>
          <circle r="11" fill="#a95605" stroke="white" strokeWidth="2" />
          <text y="5" textAnchor="middle" fill="white" fontWeight="750" fontSize="14">
            !
          </text>
        </g>
      ))}
    </svg>
  )
}

function Review({ raw, origin, units, floor, addScan, setError, back }) {
  const [name, rename] = useState(raw.name.trim().slice(0, 100))
  const [kind, setKind] = useState(origin === 'sample' ? 'living' : 'other')
  const [flags, setFlags] = useState({ align: true, includeObjects: true, includeOpenings: true })
  const [destination, setDestination] = useState('current')
  const result = useMemo(() => {
    try {
      return parseLidar(raw, { kind, ...flags })
    } catch (error) {
      return { error: error.message }
    }
  }, [raw, flags, kind])
  const { room, source, warnings } = result
  const submit = (e) => {
    e.preventDefault()
    if (!room || !name.trim()) return
    const issue = addScan({ ...room, name: name.trim() }, destination)
    if (issue) setError(issue)
  }
  const save = () => {
    const label = name.trim() || 'Scanned room'
    download(
      new Blob([JSON.stringify({ ...raw, name: label })], { type: 'application/json' }),
      label + '.sitefold-lidar.json',
    )
  }
  return (
    <form className="sf-scan-review" onSubmit={submit}>
      <div className="sf-scan-image">
        <div className="sf-scan-line">
          <b>
            {origin === 'sample' ? 'Sample scan' : origin === 'native' ? 'RoomPlan' : 'Imported scan'}
          </b>
          <button type="button" className="sf-link" onClick={save}>
            <Download size={15} />
            Save scan
          </button>
        </div>
        {room && (
          <>
            <Preview room={room} units={units} markers={result.markers} />
            <div className="sf-scan-metrics">
              <div>
                Floor area<strong>{areaText(area(room.points), units)}</strong>
              </div>
              <div>
                Perimeter<strong>{lengthText(perimeter(room.points), units)}</strong>
              </div>
              <div>
                Height<strong>{lengthText(room.height, units)}</strong>
              </div>
            </div>
            <details className="sf-scan-sizes">
              <summary>
                {room.points.length} walls · {room.openings.length} openings · {room.items.length}{' '}
                objects
              </summary>
              <div>
                {edges(room.points).map(([a, b], i) => (
                  <span key={i}>
                    Wall {i + 1} <b>{lengthText(dist(a, b), units)}</b>
                  </span>
                ))}
                {room.openings.map((o) => (
                  <span key={o.id}>
                    {o.type} <b>{lengthText(o.width, units)}</b>
                  </span>
                ))}
              </div>
            </details>
          </>
        )}
        {result.error && <p role="alert">{result.error}</p>}
      </div>
      <div className="sf-scan-config">
        <div className="sf-form">
          <label>
            Room name
            <input maxLength={100} value={name} onChange={(e) => rename(e.target.value)} required />
          </label>
          <div className="sf-pair">
            <label>
              Room type
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                {Object.entries(types).map(([key, [label]]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Destination
              <select
                value={destination}
                onChange={(e) => {
                  setDestination(e.target.value)
                  setError('')
                }}
              >
                <option value="current">{floor.name}</option>
                <option value="level">New floor</option>
                <option value="new">New project</option>
              </select>
            </label>
          </div>
        </div>
        {destination === 'current' && floor.rooms.length > 0 && (
          <p className="sf-scan-hint">
            <CornerDownRight size={14} />
            Drag the new room into place beside your existing plan.
          </p>
        )}
        <div className="sf-scan-checks">
          {Object.entries({
            align: 'Level the longest wall',
            includeOpenings: 'Doors, windows and passages',
            includeObjects: 'Furniture and fixtures',
          }).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={flags[key]}
                onChange={(e) => {
                  setFlags({ ...flags, [key]: e.target.checked })
                  setError('')
                }}
              />
              {label}
            </label>
          ))}
        </div>
        {!!warnings?.length && (
          <div className="sf-scan-warnings">
            <TriangleAlert size={16} />
            <div>
              {warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
          </div>
        )}
        <p className="sf-scan-hint">
          {source === 'walls'
            ? 'Outline reconstructed from wall ends. '
            : 'Floor outline from the scan. '}
          Check dimensions{room?.openings.some((o) => o.type === 'door') ? ' and door swings' : ''} on
          site.
        </p>
      </div>
      <footer>
        <button className="sf-link" type="button" onClick={back}>
          <ArrowLeft size={15} />
          Back
        </button>
        <button className="sf-primary" disabled={!room || !name.trim()}>
          <Plus size={16} />
          {destination === 'new'
            ? 'Create project'
            : destination === 'level'
              ? 'Add new floor'
              : 'Add to floor'}
        </button>
      </footer>
    </form>
  )
}

export default function Lidar({ close, units, floor, addScan }) {
  const [scan, setScan] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const file = useRef()
  function leave(action) {
    if (busy) return
    if (scan?.origin === 'native' && !confirm('Discard this scan? Use Save scan first to keep a copy.'))
      return
    action()
  }
  async function load(origin, read) {
    setBusy(true)
    setError('')
    try {
      const raw = await read()
      if (origin === 'native' && raw === null) return
      parseLidar(raw)
      setScan({ origin, raw })
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? 'Unreadable JSON. Choose a Sitefold LiDAR scan.'
          : e.message || 'Unable to open the scan. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={scan ? 'Review room' : 'LiDAR capture'} close={() => leave(close)}>
      {error && (
        <p className="sf-scan-error" role="alert">
          {error}
        </p>
      )}
      {scan ? (
        <Review
          {...scan}
          floor={floor}
          units={units}
          addScan={addScan}
          setError={setError}
          back={() =>
            leave(() => {
              setScan(null)
              setError('')
            })
          }
        />
      ) : (
        <div className="sf-scan-start">
          <div className="sf-scan-intro">
            <Scan size={32} strokeWidth={1.6} />
            <h3>{nativeScanner ? 'Capture one room' : 'Open a room scan'}</h3>
            <p>
              {nativeScanner
                ? 'Use the camera and LiDAR on a supported iPhone or iPad. Follow the prompts, then review the result before adding it.'
                : 'Scan with Sitefold for iOS, choose Save scan during review, then open the JSON file here.'}
            </p>
            {nativeScanner && (
              <button className="sf-primary" disabled={busy} onClick={() => load('native', scanRoom)}>
                Scan with LiDAR
                <ChevronRight size={16} />
              </button>
            )}
            <button
              className={nativeScanner ? 'sf-secondary' : 'sf-primary'}
              disabled={busy}
              onClick={() => file.current.click()}
            >
              <FileUp size={16} />
              Import scan
            </button>
            <input
              type="file"
              ref={file}
              hidden
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files[0]
                e.target.value = ''
                if (f)
                  load('file', async () => {
                    if (f.size > 2 * 1024 * 1024) throw Error('Choose a scan under 2 MB.')
                    return JSON.parse(await f.text())
                  })
              }}
            />
            <button
              className="sf-link"
              disabled={busy}
              onClick={() => load('sample', () => sampleScan)}
            >
              Try a sample scan
              <ChevronRight size={14} />
            </button>
          </div>
          <p>
            {nativeScanner ? (
              'Processing stays on your device. Save a scan to transfer it to another device.'
            ) : (
              <>
                Live capture requires the{' '}
                <a
                  href="https://github.com/tejeshdevdas-py/sitefold/tree/main/ios"
                  target="_blank"
                  rel="noreferrer"
                >
                  native iOS app
                </a>{' '}
                and a LiDAR-equipped iPhone or iPad. Files are processed locally.
              </>
            )}
          </p>
        </div>
      )}
    </Modal>
  )
}
