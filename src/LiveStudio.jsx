import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDownToLine, ArrowUpRight, Camera, Link2, Radio, Wifi } from 'lucide-react'
import { bounds } from './geometry.js'
import { Drawing, defaults } from './Drawing.jsx'
import { download } from './storage.js'
import { previewLiveBundle } from './livePayload.js'
import { nearbyAvailable } from './liveNearby.js'
import './liveStudio.css'

const labels = {
  idle: 'Ready to pair',
  creating: 'Preparing invitation',
  invite: 'Waiting for a reply',
  joining: 'Preparing reply',
  answer: 'Waiting for the other device',
  connecting: 'Connecting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  failed: 'Disconnected',
  'nearby-host': 'Waiting for nearby device',
  'nearby-browse': 'Finding nearby devices',
}
const delivery = {
  queued: 'Queued',
  sending: 'Sending',
  received: 'Delivered for review',
  duplicate: 'Already received',
  rejected: 'Other device could not receive',
  interrupted: 'Transfer interrupted',
}
const pending = ['creating', 'joining', 'connecting']

function Preview({ item, units }) {
  const rooms = useMemo(() => {
    try {
      return previewLiveBundle(item.bundle)
    } catch {
      return []
    }
  }, [item.bundle])
  if (!rooms.length) return null
  const b = bounds(rooms.flatMap((r) => r.points))
  const scale = Math.min(565 / b.w, 260 / b.d)
  const margin = 30 / scale
  return (
    <figure className="sf-live-preview">
      <svg
        role="img"
        aria-label={'Plan preview of ' + item.title}
        viewBox={[b.x - margin, b.y - margin, b.w + 2 * margin, b.d + 2 * margin].join(' ')}
      >
        <Drawing
          floor={{ rooms, dimensions: [] }}
          scale={scale}
          unit={units}
          prefs={{ ...defaults, dimensions: false, notes: false, furniture: false }}
        />
      </svg>
      <figcaption>{item.title}</figcaption>
    </figure>
  )
}

function WallPreview({ walls }) {
  const b = bounds(
    walls.flatMap(([x1, y1, x2, y2]) => [
      { x: x1, y: y1 },
      { x: x2, y: y2 },
    ]),
  )
  const margin = Math.max(0.2, Math.max(b.w, b.d) * 0.13)
  return (
    <figure className="sf-live-preview sf-live-wall-preview">
      <svg
        role="img"
        aria-label="In-progress room walls"
        viewBox={[b.x - margin, b.y - margin, b.w + 2 * margin, b.d + 2 * margin].join(' ')}
      >
        <g stroke="currentColor" strokeLinecap="round" fill="none">
          {walls.map(([x1, y1, x2, y2], i) => (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              strokeWidth="3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      </svg>
      <figcaption>Live LiDAR preview · In progress</figcaption>
    </figure>
  )
}

function PairingInput({ label, submitLabel, onSubmit, run }) {
  const [text, setText] = useState('')
  const file = useRef()
  return (
    <form
      className="sf-live-paste"
      onSubmit={(event) => {
        event.preventDefault()
        run(() => onSubmit(text))
      }}
    >
      <label>
        {label} text
        <textarea
          value={text}
          rows={2}
          maxLength={32000}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="fs-buttons">
        <button type="button" onClick={() => file.current.click()}>
          Open {label.toLowerCase()} file
        </button>
        <button type="submit" disabled={!text.trim()}>
          {submitLabel}
        </button>
      </div>
      <input
        type="file"
        ref={file}
        hidden
        tabIndex={-1}
        aria-label={'Choose ' + label.toLowerCase() + ' file'}
        accept=".json,application/json"
        onChange={(event) => {
          const packet = event.target.files[0]
          event.target.value = ''
          if (packet)
            run(async () => {
              if (packet.size > 32000) throw Error('Choose a Sitefold pairing file under 32 KB.')
              return onSubmit(await packet.text())
            })
        }}
      />
    </form>
  )
}

function PairingOutput({ text, type, run }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="sf-live-share">
      <button
        className="fs-primary"
        type="button"
        onClick={() =>
          download(
            new Blob([text], { type: 'application/json' }),
            'Sitefold-' + type.toLowerCase() + '.json',
          )
        }
      >
        <ArrowDownToLine size={16} /> Share {type.toLowerCase()} file
      </button>
      <details>
        <summary>Copy {type.toLowerCase()} text</summary>
        <label>
          {type} to share
          <textarea
            readOnly
            value={text}
            rows={3}
            spellCheck={false}
            onFocus={(event) => event.target.select()}
          />
        </label>
        {globalThis.navigator?.clipboard && (
          <button
            type="button"
            onClick={() =>
              run(async () => {
                await navigator.clipboard.writeText(text)
                setCopied(true)
              })
            }
          >
            {copied ? 'Copied' : 'Copy text'}
          </button>
        )}
      </details>
    </div>
  )
}

function Pairing({ live, state, run, startCapture }) {
  const { status, signal, sessionCode, outbox } = state
  const [joining, chooseJoin] = useState(false)
  const idle = ['idle', 'failed'].includes(status)
  return (
    <section className="fs-controls sf-live-control" aria-label="Live scan connection">
      <div className="sf-live-status">
        <h3>
          <Wifi size={19} /> Local connection · Beta
        </h3>
        <span data-state={status} role="status">
          {labels[status]}
        </span>
      </div>
      {sessionCode && !idle && (
        <p>
          Pairing code <strong>{sessionCode}</strong>
        </p>
      )}
      {idle && (
        <>
          <p>
            Once paired, each new capture you accept shares room names, measurements and included
            fixtures. Photos and notes stay here.
          </p>
          {nearbyAvailable && (
            <div className="sf-live-nearby">
              <h4>Nearby iPhone or iPad</h4>
              <p>Host here, then choose the matching code on the other device.</p>
              <div className="fs-buttons">
                <button
                  type="button"
                  className="fs-primary"
                  onClick={() => run(() => live.nearby('host'))}
                >
                  Host nearby
                </button>
                <button type="button" onClick={() => run(() => live.nearby('browse'))}>
                  Find nearby device
                </button>
              </div>
            </div>
          )}
          <p>
            Connect two devices on the same Wi-Fi. Exchange the invitation and reply with someone you
            trust. Pairing files can contain local network addresses.
          </p>
          <div className="fs-buttons">
            <button
              type="button"
              className={nearbyAvailable ? '' : 'fs-primary'}
              onClick={() => run(live.createInvite)}
            >
              <Link2 size={16} /> Create invitation
            </button>
            <button type="button" aria-expanded={joining} onClick={() => chooseJoin(!joining)}>
              Join with invitation
            </button>
          </div>
          {joining && (
            <PairingInput
              label="Invitation"
              submitLabel="Join session"
              onSubmit={live.join}
              run={run}
            />
          )}
        </>
      )}
      {status === 'invite' && (
        <>
          <p>
            Share the invitation. On the other device, choose Join with invitation and send its reply
            back here.
          </p>
          <PairingOutput type="Invitation" text={signal} run={run} />
          <PairingInput label="Reply" submitLabel="Connect devices" onSubmit={live.connect} run={run} />
        </>
      )}
      {status === 'answer' && (
        <>
          <p>Send this reply back to the device that invited you. Keep both devices on Wi-Fi.</p>
          <PairingOutput type="Reply" text={signal} run={run} />
        </>
      )}
      {pending.includes(status) && <p>Keep this device on the local network while Sitefold pairs.</p>}
      {status === 'nearby-host' && (
        <p>On the other device, choose Find nearby device and select Sitefold {sessionCode}.</p>
      )}
      {['connected', 'reconnecting'].includes(status) && (
        <>
          <p>
            Sitefold sends room geometry from accepted captures. The other device reviews each capture
            before adding it.
          </p>
          <button type="button" className="fs-primary" onClick={startCapture}>
            <Camera size={16} /> Open room capture <ArrowUpRight size={14} />
          </button>
        </>
      )}
      {!idle && (
        <button
          type="button"
          onClick={() => {
            live.end()
            chooseJoin(false)
          }}
        >
          {status === 'connected' || status === 'reconnecting' ? 'End live session' : 'Cancel pairing'}
        </button>
      )}
      {!!outbox.length && (
        <div className="sf-live-outbox">
          <h4>Outgoing captures</h4>
          <ul>
            {outbox.map((item) => (
              <li key={item.id}>
                <span>
                  <b>{item.title}</b>
                  <small>{delivery[item.status]}</small>
                </span>
                {item.status === 'queued' && (
                  <button type="button" onClick={() => live.unpublish(item.id)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export default function LiveStudio({ live, units, open, onReview, run, choose }) {
  const state = useSyncExternalStore(live.subscribe, live.getSnapshot, live.getSnapshot)
  const [selected, select] = useState('')
  const item = state.inbox.find((entry) => entry.id === selected) ?? state.inbox[0]
  return (
    <>
      <section className="fs-view sf-live-inbox" aria-label="Received captures">
        {state.preview && <WallPreview walls={state.preview} />}
        <h3>Received captures {state.inbox.length > 0 && <span>{state.inbox.length}</span>}</h3>
        {state.error && (
          <p role="alert" className="fs-warning">
            {state.error}
            {state.status === 'failed' && (
              <button type="button" onClick={() => choose('crew')}>
                Exchange files with Team
              </button>
            )}
          </p>
        )}
        {item ? (
          <>
            <Preview units={units} item={item} />
            <div className="sf-live-inbox-list" aria-label="Captures awaiting review">
              {state.inbox.map((entry) => (
                <button
                  type="button"
                  aria-pressed={entry === item}
                  key={entry.id}
                  onClick={() => select(entry.id)}
                >
                  <b>{entry.title}</b>
                  <small>
                    {entry.count} {entry.count === 1 ? 'room' : 'rooms'}
                  </small>
                </button>
              ))}
            </div>
            <div className="fs-buttons">
              <button type="button" className="fs-primary" onClick={() => onReview(item)}>
                Review scan
              </button>
              <button type="button" onClick={() => live.discard(item.id)}>
                Dismiss
              </button>
            </div>
          </>
        ) : (
          <div className="sf-live-empty">
            <Radio size={29} strokeWidth={1.5} />
            <strong>No captures waiting</strong>
            <p>Room scans from the paired device appear here for review.</p>
          </div>
        )}
      </section>
      <Pairing live={live} state={state} run={run} startCapture={() => open('lidar')} />
    </>
  )
}
