import { useMemo, useRef, useState } from 'react'
import {
  Camera,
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
import {
  captureLabel,
  nativeScanner,
  nativeCameraRoom,
  nativeCapture,
  scanCameraRoom,
  scanRoom,
} from './native.js'
import { cameraScale, cameraSource, wallFit } from './cameraRoom.js'
import { area, areaText, bounds, lengthText, perimeter, edges, dist } from './geometry.js'
import { Drawing, defaults } from './Drawing.jsx'
import { download } from './storage.js'
import { parseLidar } from './lidar.js'
import { sampleScan } from './sampleScan.js'
import { sampleFloor, sampleKinds } from './sampleFloor.js'
import { readScans, unpackScans, packScans } from './scanBundle.js'
import MergeReview from './MergeReview.jsx'
import WalkBuildingReview from './WalkBuildingReview.jsx'
import './lidar.css'

function Preview({ room, units, markers, referenceEdge }) {
  const box = bounds(room.points)
  const reference = referenceEdge >= 0 && edges(room.points)[referenceEdge]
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
      {reference && (
        <line
          x1={reference[0].x}
          y1={reference[0].y}
          x2={reference[1].x}
          y2={reference[1].y}
          stroke="#00b99c"
          strokeWidth="3"
          vectorEffect="non-scaling-stroke"
          strokeLinecap="round"
        >
          <title>Reference wall · {lengthText(room.camera.referenceLength, units)}</title>
        </line>
      )}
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

function Review({ raw, origin, units, floor, addScan, setError, back, combine }) {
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
  const camera = room?.camera
  const fit = wallFit(camera, units)
  const sourceName = { sample: 'Sample scan', native: 'RoomPlan', file: 'Imported scan' }
  const ceiling =
    camera && !camera.heightMeasured
      ? 'Default height'
      : camera?.heightEntered
        ? 'Entered height'
        : 'Height'
  const submit = (e) => {
    e.preventDefault()
    if (!room || !name.trim()) return
    const title = name.trim()
    const selected = {
      ...raw,
      name: title,
      openings: flags.includeOpenings ? raw.openings : [],
      objects: flags.includeObjects
        ? raw.objects
        : raw.objects.filter((item) => item?.type === 'stairs'),
    }
    const issue = addScan({ ...room, name: title }, destination, selected)
    if (issue) setError(issue)
  }
  const save = () => {
    const label = name.trim() || 'Scanned room'
    download(
      new Blob([JSON.stringify({ ...raw, name: label })], { type: 'application/json' }),
      label + (raw.camera ? '.sitefold-room.json' : '.sitefold-lidar.json'),
    )
  }
  return (
    <form className="sf-scan-review" onSubmit={submit}>
      <div className="sf-scan-image">
        <div className="sf-scan-line">
          <b>{camera ? cameraSource(camera) : sourceName[origin]}</b>
          <button type="button" className="sf-link" onClick={save}>
            <Download size={15} />
            Save scan
          </button>
        </div>
        {room && (
          <>
            <Preview
              room={room}
              units={units}
              markers={result.markers}
              referenceEdge={result.referenceEdge}
            />
            <div className="sf-scan-metrics">
              <div>
                Floor area<strong>{areaText(area(room.points), units)}</strong>
              </div>
              <div>
                Perimeter<strong>{lengthText(perimeter(room.points), units)}</strong>
              </div>
              <div>
                {ceiling}
                <strong>{lengthText(room.height, units)}</strong>
              </div>
            </div>
            {camera && (
              <div className="sf-scan-calibration">
                <strong>{cameraScale(camera, units)}</strong>
                <span>Experimental camera capture · Verify dimensions on site</span>
                {fit && <span>Wall fit · {fit}</span>}
              </div>
            )}
            <details className="sf-scan-sizes">
              <summary>
                {room.points.length} walls · {room.openings.length} openings
                {(!camera || room.items.length > 0) && ' · ' + room.items.length + ' objects'}
              </summary>
              <div>
                {edges(room.points).map(([a, b], i) => (
                  <span key={i}>
                    Wall {i + 1}
                    {result.referenceEdge === i && ' (ref)'} <b>{lengthText(dist(a, b), units)}</b>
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
            ...((!camera || raw.openings.length) && { includeOpenings: 'Doors, windows and passages' }),
            ...((!camera || raw.objects.length) && { includeObjects: 'Furniture and fixtures' }),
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
          {camera ? (
            <span>
              {fit && 'Wall fit measures agreement between the scan and the outline. '}
              Verify a separate length on site before estimating.
            </span>
          ) : (
            <span>
              {source === 'walls'
                ? 'Outline reconstructed from wall ends. '
                : 'Floor outline from the scan. '}
              Check dimensions{room?.openings.some((o) => o.type === 'door') ? ' and door swings' : ''}{' '}
              on site.
            </span>
          )}
        </p>
        <button
          type="button"
          className="sf-link"
          onClick={() => combine({ ...raw, name: name.trim() || raw.name }, kind)}
        >
          Align with other rooms
          <ChevronRight size={14} />
        </button>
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

function reviewInput(batch, origin) {
  if (batch.scans.some((s) => s.storey != null || s.elevation != null)) return { origin, walk: batch }
  if (batch.scans.length === 1) return { origin, raw: batch.scans[0] }
  return { origin, batch, kinds: origin === 'sample' ? sampleKinds : [] }
}

export default function Lidar({
  close,
  units,
  floor,
  addScan,
  addMergedRooms,
  addBuilding,
  live,
  initialLive,
}) {
  const [scan, setScan] = useState(() =>
    initialLive ? reviewInput(unpackScans([initialLive.bundle]), 'live') : null,
  )
  function accepted(issue, publish) {
    if (issue) return issue
    if (scan?.origin === 'live') live.accept(initialLive.id)
    else publish()
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const file = useRef()
  function leave(action) {
    if (busy) return
    if (
      scan?.origin === 'native' &&
      !confirm('Discard this capture? Save the measurements first to keep a copy.')
    )
      return
    action()
  }
  async function load(origin, read) {
    setBusy(true)
    setError('')
    let input
    try {
      input = await read()
      if (origin === 'native' && input === null) return
      const batch = origin === 'file' ? input : unpackScans([input])
      setScan(reviewInput(batch, origin))
    } catch (e) {
      // Unlike an imported file, a live scan might be the only copy. Keep it
      // available for export if any one floor outline fails validation.
      if (origin === 'native' && input) {
        const remaining =
          input.format === 'sitefold-lidar-floor' && Array.isArray(input.scans)
            ? input.scans.filter((s) => {
                try {
                  parseLidar(s)
                  return true
                } catch {
                  return false
                }
              })
            : []
        setScan({
          origin,
          failed: input,
          remaining: remaining.length < input.scans?.length ? remaining : [],
        })
      }
      setError(
        e instanceof SyntaxError
          ? 'Unreadable JSON. Choose a Sitefold room scan.'
          : e.message || 'Unable to open the scan. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={
        scan?.walk
          ? 'Review building'
          : scan?.batch
            ? 'Align room scans'
            : scan
              ? 'Review room'
              : captureLabel
      }
      close={() => leave(close)}
    >
      {error && (
        <p className="sf-scan-error" role="alert">
          {error}
        </p>
      )}
      {scan?.failed ? (
        <div className="sf-scan-start">
          <div className="sf-scan-intro">
            <h3>Keep your measurements</h3>
            <p>Save the original capture before leaving. No rooms have been added to the project.</p>
            <button
              className="sf-primary"
              onClick={() =>
                download(
                  new Blob([JSON.stringify(scan.failed)], { type: 'application/json' }),
                  scan.failed.camera
                    ? 'Original capture.sitefold-room.json'
                    : 'Original capture.sitefold-lidar.json',
                )
              }
            >
              Save original capture
            </button>
            {!!scan.remaining.length && (
              <button
                className="sf-secondary"
                onClick={() => load('native', () => packScans(scan.remaining, true))}
              >
                Review valid rooms ({scan.remaining.length})
              </button>
            )}
          </div>
        </div>
      ) : scan?.walk ? (
        <WalkBuildingReview
          batch={scan.walk}
          units={units}
          accept={(name, floors, batch) =>
            accepted(addBuilding(name, floors), () => live.publish(batch))
          }
          setError={setError}
          back={() =>
            leave(() => {
              setScan(null)
              setError('')
            })
          }
        />
      ) : scan?.batch ? (
        <MergeReview
          {...scan}
          floor={floor}
          units={units}
          addMergedRooms={(rooms, dest, name) =>
            accepted(addMergedRooms(rooms, dest, name), () =>
              live.publishRooms(rooms, { sharedFrame: true }),
            )
          }
          setError={setError}
          back={() =>
            leave(() => {
              setScan(null)
              setError('')
            })
          }
        />
      ) : scan ? (
        <Review
          {...scan}
          floor={floor}
          units={units}
          addScan={(room, dest, selected) =>
            accepted(addScan(room, dest), () => live?.publish(selected))
          }
          combine={(raw, kind) =>
            setScan({ origin: scan.origin, batch: packScans([raw]), kinds: [kind] })
          }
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
          <div className={nativeCameraRoom ? 'sf-scan-choices' : 'sf-scan-intro'}>
            {nativeCameraRoom ? (
              <>
                <button
                  className="sf-primary"
                  aria-label="Scan with camera"
                  disabled={busy}
                  onClick={() => load('native', scanCameraRoom)}
                >
                  <Camera size={23} />
                  <span>
                    Scan with camera<small>Connected rooms, photos or video · No LiDAR needed</small>
                  </span>
                  <ChevronRight size={17} />
                </button>
                {nativeScanner && (
                  <button
                    className="sf-secondary"
                    aria-label="Scan with LiDAR"
                    disabled={busy}
                    onClick={() =>
                      load('native', () => (live ? live.captureRoom(scanRoom) : scanRoom()))
                    }
                  >
                    <Scan size={23} />
                    <span>
                      Scan with LiDAR<small>One room or a connected floor</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                )}
              </>
            ) : (
              <>
                <Scan size={32} strokeWidth={1.6} />
                <h3>{nativeScanner ? 'Scan a room or floor' : 'Open room scans'}</h3>
                <p>
                  {nativeScanner
                    ? 'Choose Connected rooms in the scanner to capture a whole floor. Keep the camera tracking as you move between rooms.'
                    : 'Select up to 12 camera or LiDAR scans together, or open a connected floor from Sitefold for iOS. Review the aligned plan before adding it.'}
                </p>
              </>
            )}
            {nativeScanner && !nativeCameraRoom && (
              <button
                className="sf-primary"
                disabled={busy}
                onClick={() => load('native', () => (live ? live.captureRoom(scanRoom) : scanRoom()))}
              >
                Scan with LiDAR
                <ChevronRight size={16} />
              </button>
            )}
            <button
              className={nativeCapture ? 'sf-secondary' : 'sf-primary'}
              disabled={busy}
              onClick={() => file.current.click()}
            >
              <FileUp size={16} />
              Import scans
            </button>
            <input
              type="file"
              multiple
              ref={file}
              hidden
              accept=".json,application/json"
              onChange={(e) => {
                const files = Array.from(e.target.files)
                e.target.value = ''
                if (files.length) load('file', () => readScans(files))
              }}
            />
            <button
              className="sf-secondary"
              disabled={busy}
              onClick={() => load('sample', () => packScans(sampleFloor))}
            >
              Try four room scans
              <ChevronRight size={14} />
            </button>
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
            {nativeCapture ? (
              'Scans are processed on this device. Check each measurement before adding a room to your plan.'
            ) : (
              <>
                Use the{' '}
                <a
                  href="https://github.com/tejeshdevdas-py/sitefold/tree/main/ios"
                  target="_blank"
                  rel="noreferrer"
                >
                  native iOS app
                </a>{' '}
                to scan with the camera on iPhones and iPads without LiDAR. Imported scans are processed
                locally.
              </>
            )}
          </p>
        </div>
      )}
    </Modal>
  )
}
