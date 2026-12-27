import { printPage } from './native.js'
import { useState, useRef } from 'react'
import { Camera, ImagePlus, Trash2, MapPin, FileText, Printer, Plus } from 'lucide-react'
import { Modal, Icon } from './ui.jsx'
import { uid, freePin, areaText, area, perimeter, lengthText, wallArea } from './geometry.js'
import { photo, download } from './storage.js'
import { Drawing, floorBounds, defaults } from './Drawing.jsx'

export function NoteEditor({ rooms, initial, close, save, remove, toast }) {
  const [roomId, setRoom] = useState(initial.room.id)
  const [n, set] = useState({ title: '', text: '', photo: '', status: 'Open', ...initial.data })
  const [busy, working] = useState(false)
  const room = rooms.find((r) => r.id === roomId)
  const change = (v) => set((a) => ({ ...a, ...v }))
  async function pick(e) {
    const file = e.target.files[0]
    if (!file) return
    working(true)
    try {
      change({ photo: await photo(file) })
    } catch {
      alert('Choose a supported photo under 30 MB.')
    } finally {
      working(false)
    }
  }
  return (
    <Modal title={n.id ? 'Edit field note' : 'New field note'} close={close}>
      <form
        className="sf-form"
        onSubmit={(e) => {
          e.preventDefault()
          const title = n.title.trim() || n.text.slice(0, 55).trim() || (n.photo ? 'Site photo' : '')
          if (!title) return
          const location =
            room.id === initial.room.id && n.x !== undefined ? { x: n.x, y: n.y } : freePin(room)
          if (room.notes.length >= 300 && !room.notes.some((a) => a.id === n.id)) {
            alert('This room already has 300 notes. Choose another room or remove a note first.')
            return
          }
          save(room, { ...n, id: n.id || uid(), ...location, title })
          close()
        }}
      >
        <div className="sf-pair">
          <label>
            Room
            <select value={roomId} onChange={(e) => setRoom(e.target.value)}>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={n.status} onChange={(e) => change({ status: e.target.value })}>
              <option>Open</option>
              <option>Resolved</option>
              <option>Observation</option>
            </select>
          </label>
        </div>
        <label>
          Title
          <input
            maxLength="90"
            value={n.title}
            onChange={(e) => change({ title: e.target.value })}
            placeholder="e.g. Water mark on ceiling"
          />
        </label>
        <label>
          Details
          <textarea
            maxLength="5000"
            rows="3"
            value={n.text}
            onChange={(e) => change({ text: e.target.value })}
            placeholder="Add measurements, damage or follow-up work"
          />
        </label>
        {n.photo ? (
          <div className="sf-photo">
            <img src={n.photo} alt="Attached site photo" />
            <Icon icon={Trash2} title="Remove photo" onClick={() => change({ photo: '' })} />
          </div>
        ) : (
          <div className="sf-pair">
            <label className="sf-pick">
              <Camera size={19} />
              Take photo
              <input type="file" accept="image/*" capture="environment" onChange={pick} />
            </label>
            <label className="sf-pick">
              <ImagePlus size={19} />
              Attach photo
              <input type="file" accept="image/*" onChange={pick} />
            </label>
          </div>
        )}
        <footer>
          {n.id && (
            <button
              type="button"
              className="sf-link danger"
              onClick={() => {
                remove()
                close()
              }}
            >
              Delete
            </button>
          )}
          <button type="button" className="sf-secondary" onClick={close}>
            Cancel
          </button>
          <button
            className="sf-primary"
            disabled={busy || !(n.photo || n.text.trim() || n.title.trim())}
          >
            Save note
          </button>
        </footer>
      </form>
    </Modal>
  )
}
export function Notes({ floor, editNote, open, showPin }) {
  const notes = floor.rooms.flatMap((r) => r.notes.map((n, i) => ({ r, n, i })))
  return (
    <section className="sf-notes">
      <div>
        <header>
          <div>
            <h1>Field notes</h1>
            <p>
              {floor.name} · {notes.length} {notes.length === 1 ? 'entry' : 'entries'}
            </p>
          </div>
          <button className="sf-secondary" onClick={() => open('report')}>
            <FileText size={17} />
            Site report
          </button>
          <button
            className="sf-primary"
            onClick={() => editNote(floor.rooms[0], {})}
            disabled={!floor.rooms.length}
          >
            <Plus size={17} />
            Add note
          </button>
        </header>
        {notes.length ? (
          <div className="sf-cards">
            {notes.map(({ r, n, i }) => (
              <article key={n.id}>
                <button onClick={() => editNote(r, n)}>
                  {n.photo && <img src={n.photo} alt={n.title} />}
                  <div>
                    <small>{n.status}</small>
                    <h3>{n.title}</h3>
                    <p>{n.text}</p>
                  </div>
                </button>
                <button className="sf-link" onClick={() => showPin(r, n)}>
                  <MapPin size={15} />
                  {r.name} · Pin {i + 1}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="sf-none">
            <Camera size={36} />
            <h2>Document the site</h2>
            <p>
              {floor.rooms.length
                ? 'Attach photos and observations to a room, or place a pin directly on the floor plan.'
                : 'Add a room on the floor plan to start taking notes.'}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
export function Plate({ floor, units, style }) {
  const { x, y, w, d } = floorBounds(floor)
  return (
    <svg
      viewBox={[x - 1.25, y - 1.25, w + 2.5, d + 2.5].join(' ')}
      xmlns="http://www.w3.org/2000/svg"
      fontFamily="Inter Variable,Arial,sans-serif"
    >
      <Drawing floor={floor} scale={72} unit={units} prefs={{ ...defaults, underlay: false, style }} />
    </svg>
  )
}
export function Report({ project, units, close, onlyPlan }) {
  const ref = useRef()
  const labels = ['Room', 'Floor', 'Perimeter', 'Net walls', 'Ceiling height']
  return (
    <div
      className="sf-report"
      role="dialog"
      aria-modal="true"
      aria-label="Site report"
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close()
      }}
    >
      <header>
        <button autoFocus className="sf-secondary" onClick={close}>
          Close
        </button>
        <b>{onlyPlan ? 'Floor plan' : 'Site report'}</b>
        <button className="sf-primary" onClick={printPage}>
          <Printer size={16} /> Print / PDF
        </button>
      </header>
      {project.floors.map((f) => (
        <article key={f.id}>
          <small>Sitefold · {new Date().toLocaleDateString()}</small>
          <h1>{project.name}</h1>
          <p>{[project.client, project.address].filter(Boolean).join(' · ')}</p>
          <h2>
            {f.name} ·{' '}
            {areaText(
              f.rooms.reduce((s, r) => s + area(r.points), 0),
              units,
            )}
          </h2>
          {f.rooms.length > 0 && <Plate floor={f} units={units} />}
          {!onlyPlan && (
            <>
              <table>
                <thead>
                  <tr>
                    {labels.map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {f.rooms.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td>{areaText(area(r.points), units)}</td>
                      <td>{lengthText(perimeter(r.points), units)}</td>
                      <td>{areaText(wallArea(r, f), units)}</td>
                      <td>{lengthText(r.height, units)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {f.rooms.map((r) =>
                r.notes.map((n, i) => (
                  <section key={n.id}>
                    <div>
                      <small>
                        {r.name} · Pin {i + 1} · {n.status}
                      </small>
                      <h3>{n.title}</h3>
                      <p>{n.text}</p>
                    </div>
                    {n.photo && <img src={n.photo} alt={n.title} />}
                  </section>
                )),
              )}
            </>
          )}
          <p className="sf-fine">
            Verify dimensions on site. Room areas use the drawn outlines. Printing may change the scale.
          </p>
        </article>
      ))}
    </div>
  )
}
export function exportGraphic(svg, name, format, toast) {
  const node = svg.cloneNode(true)
  const { width: w, height: h } = node.viewBox.baseVal
  const factor = 3000 / Math.max(w, h)
  node.setAttribute('width', Math.ceil(w * factor))
  node.setAttribute('height', Math.ceil(h * factor))
  const blob = new Blob([new XMLSerializer().serializeToString(node)], {
    type: 'image/svg+xml;charset=utf-8',
  })
  if (format === 'svg') return download(blob, name + '.svg')
  const im = new Image()
  im.onload = () => {
    URL.revokeObjectURL(im.src)
    const c = document.createElement('canvas')
    c.width = im.width
    c.height = im.height
    const g = c.getContext('2d')
    g.fillStyle = 'white'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(im, 0, 0)
    c.toBlob((pic) =>
      pic ? download(pic, name + '.png') : toast('Could not render the PNG. Try SVG.'),
    )
  }
  im.onerror = () => {
    URL.revokeObjectURL(im.src)
    toast('Could not render the PNG. Try SVG.')
  }
  im.src = URL.createObjectURL(blob)
}
