import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  DoorOpen,
  Filter,
  Layers,
  Route,
  Ruler,
  Sofa,
  X,
} from 'lucide-react'
import { reviewProject } from './planReview.js'
import './planReview.css'

const categories = {
  openings: ['Openings', DoorOpen],
  furniture: ['Furniture', Sofa],
  walls: ['Walls', Ruler],
  access: ['Connections', Route],
}

function Finding({ result, inspect }) {
  const [category, Icon] = categories[result.category]
  const conflict = result.severity === 'conflict'
  const { floorId, selection, floorName, roomName } = result
  const target = selection.item
    ? 'item'
    : selection.opening
      ? 'opening'
      : selection.wall != null
        ? 'wall'
        : 'room'
  return (
    <li className={conflict ? 'conflict' : 'check'}>
      <span className="sf-review-symbol">
        <Icon size={18} />
      </span>
      <div>
        <div className="sf-review-path">
          <b>{conflict ? 'Conflict' : 'Check'}</b>
          <span>
            {floorName} · {roomName}
            {selection.wall != null && ' · Wall ' + (selection.wall + 1)}
          </span>
        </div>
        <h3>{result.title}</h3>
        <p>{result.detail}</p>
      </div>
      <button
        className="sf-secondary"
        aria-label={'Show ' + target + ' in ' + roomName + ' on ' + floorName + ' · ' + category}
        onClick={() => inspect(floorId, selection)}
      >
        Show {target}
        <ArrowUpRight size={14} />
      </button>
    </li>
  )
}

function Empty({ empty, filtered, reset }) {
  return (
    <div className="sf-review-empty">
      {filtered ? <Filter size={27} /> : empty ? <Layers size={27} /> : <CheckCircle2 size={30} />}
      <h3>{filtered ? 'No matching findings' : empty ? 'No rooms to check' : 'No conflicts found'}</h3>
      <p>
        {filtered
          ? 'Try another floor or category.'
          : empty
            ? 'Add a room to the floor plan, then review it here.'
            : 'The drawing passed the checks for wall alignment, furniture fit, openings and room connections.'}
      </p>
      {filtered && (
        <button className="sf-secondary" onClick={reset}>
          Clear filters
        </button>
      )}
    </div>
  )
}

export default function PlanReview({ project, floor, units, close, inspect }) {
  const dialog = useRef(null)
  const [scope, setScope] = useState('')
  const [category, setCategory] = useState('')
  const [level, setLevel] = useState('')
  const [limit, setLimit] = useState(40)
  useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  const findings = useMemo(() => reviewProject(project, units), [project.floors, units])
  const scoped = findings.filter(
    (r) => (!scope || r.floorId === scope) && (!category || r.category === category),
  )
  const filtered = level ? scoped.filter((r) => r.severity === level) : scoped
  const conflicts = scoped.filter((r) => r.severity === 'conflict').length
  const rooms = project.floors.reduce((sum, f) => sum + f.rooms.length, 0)
  const active = !!(scope || category || level)
  const apply = (setter, value) => {
    setter(value)
    setLimit(40)
  }
  const reset = () => {
    setScope('')
    setCategory('')
    setLevel('')
    setLimit(40)
  }
  const counts = [
    ['', 'All', scoped.length],
    ['conflict', 'Conflicts', conflicts],
    ['check', 'Checks', scoped.length - conflicts],
  ]
  return (
    <dialog
      ref={dialog}
      className="sf-review"
      aria-label="Plan review"
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="sf-review-body">
        <header>
          <span className="sf-review-brand">
            <ClipboardCheck size={21} />
          </span>
          <div>
            <h2>Plan review</h2>
            <p>
              {rooms} {rooms === 1 ? 'room' : 'rooms'} · {project.floors.length}{' '}
              {project.floors.length === 1 ? 'floor' : 'floors'}
            </p>
          </div>
          <button className="sf-icon" aria-label="Close plan review" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {!!findings.length && (
          <div className="sf-review-controls">
            <div className="sf-review-tabs" role="group" aria-label="Finding priority">
              {counts.map(([id, text, count]) => (
                <button key={id} onClick={() => apply(setLevel, id)} aria-pressed={id === level}>
                  {text}
                  <b>{count}</b>
                </button>
              ))}
            </div>
            <div className="sf-review-selects">
              {project.floors.length > 1 && (
                <select
                  aria-label="Filter by floor"
                  value={scope}
                  onChange={(e) => apply(setScope, e.target.value)}
                >
                  <option value="">All floors</option>
                  {project.floors.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name || 'Unnamed floor'}
                      {f.id === floor?.id ? ' (current)' : ''}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="Filter by category"
                value={category}
                onChange={(e) => apply(setCategory, e.target.value)}
              >
                <option value="">All categories</option>
                {Object.entries(categories).map(([id, [text]]) => (
                  <option key={id} value={id}>
                    {text}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <div className="sf-review-list" key={JSON.stringify([scope, category, level])}>
          {filtered.length ? (
            <>
              <ul>
                {filtered.slice(0, limit).map((result) => (
                  <Finding key={result.id} result={result} inspect={inspect} />
                ))}
              </ul>
              {filtered.length > limit && (
                <button className="sf-review-more sf-link" onClick={() => setLimit((n) => n + 40)}>
                  Show more findings
                </button>
              )}
            </>
          ) : (
            <Empty empty={!rooms} filtered={active} reset={reset} />
          )}
        </div>
        <footer>
          <p>
            Checks use drawn boundaries and door swings. Room connections are reviewed separately on
            each floor.
          </p>
          <span role="status">
            {filtered.length} {filtered.length === 1 ? 'finding' : 'findings'}
          </span>
        </footer>
      </div>
    </dialog>
  )
}
