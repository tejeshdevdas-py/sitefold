import { printPage } from './native.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { finishes } from './finishes.js'
import {
  ArrowDownToLine,
  Box,
  Clock3,
  Copy,
  DoorOpen,
  FileText,
  Grid2X2,
  Link2,
  PaintRoller,
  Pencil,
  Plus,
  Printer,
  Ruler,
  Search,
  SquareDashed,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  blankEstimate,
  breakdown,
  currencies,
  estimateCSV,
  lineCost,
  newLine,
  rules,
  takeoff,
  templates,
} from './costing.js'
import { uid } from './geometry.js'
import { download } from './storage.js'
import './estimate.css'

const icons = {
  floor: Grid2X2,
  ceiling: SquareDashed,
  walls: PaintRoller,
  perimeter: Ruler,
  trim: Ruler,
  volume: Box,
  manual: FileText,
  doors: DoorOpen,
  windows: Grid2X2,
}
const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format
const rateLabel = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  .format
function amountLabel(item, n = item.quantity, billUnit = item.billUnit) {
  const plurals = { hour: 'hours', day: 'days', box: 'boxes', job: 'jobs' }
  return quantity(n) + ' ' + (n === 1 ? billUnit : plurals[billUnit] || billUnit)
}

function downloadCSV(project) {
  const blob = new Blob(['\uFEFF', estimateCSV(project)], { type: 'text/csv;charset=utf-8' })
  download(blob, (project.name || 'Project') + ' - Estimate.csv')
}

// Keep intermediate input such as "2." in the field while updating the live total.
function NumberField({ label, value, change, max = 1e7, digits = 2, fixed = false }) {
  const [editing, setEditing] = useState(null)
  const original = useRef(value)
  const scale = 10 ** digits
  const display = fixed ? value.toFixed(digits) : String(value)
  return (
    <input
      type="number"
      aria-label={label}
      inputMode="decimal"
      min="0"
      max={max}
      step={1 / scale}
      value={editing ?? display}
      onFocus={(e) => {
        original.current = value
        e.currentTarget.select()
      }}
      onChange={(e) => {
        const raw = e.target.value
        setEditing(raw)
        const n = Math.min(max, Math.max(0, Number(raw)))
        const next = Math.round(n * scale) / scale
        if (Number.isFinite(next) && next !== value) change(next)
      }}
      onBlur={() => setEditing(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && editing !== null) {
          e.preventDefault()
          e.stopPropagation()
          change(original.current)
          e.currentTarget.blur()
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

function LineEditor({
  initial,
  floors,
  units,
  currency,
  money,
  close,
  save,
  remove,
  measure,
  duplicate,
}) {
  const [draft, setDraft] = useState(initial)
  const [deleting, setDeleting] = useState(false)
  const dialog = useRef(null)
  const edit = (changes) => {
    setDeleting(false)
    setDraft({ ...draft, ...changes })
  }
  const calculated = lineCost(floors, draft, measure)
  const manual = draft.rule === 'manual'
  const allowedUnits = rules[draft.rule].units
  const incompleteCoverage = draft.coverage === null
  const valid = draft.title.trim() && !calculated.missing && !incompleteCoverage
  useLayoutEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  function changeRule(rule) {
    const choices = rules[rule].units
    const unit = choices.includes(draft.unit)
      ? draft.unit
      : choices[units === 'ft' && rule !== 'manual' && choices.length > 1 ? 1 : 0]
    edit({
      rule,
      unit,
      coverage: unit === draft.unit && rules[rule].measure ? draft.coverage : 0,
      waste: rules[rule].opening ? 0 : draft.waste,
      quantity: rule === 'manual' ? calculated.base : draft.quantity,
    })
  }
  return (
    <dialog
      ref={dialog}
      className="sf-est-dialog"
      aria-label={remove ? 'Edit item' : 'Add item'}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) save({ ...draft, title: draft.title.trim(), coverage: draft.coverage || 0 })
        }}
      >
        <div className="sf-est-bar">
          <h2>{remove ? 'Edit item' : 'Add item'}</h2>
          <div className="sf-est-actions">
            {duplicate && (
              <button
                type="button"
                className="sf-est-icon"
                aria-label="Duplicate item"
                title="Duplicate item"
                disabled={!valid}
                onClick={() => duplicate(draft)}
              >
                <Copy size={16} />
              </button>
            )}
            <button type="button" className="sf-est-icon" aria-label="Close" onClick={close}>
              <X size={18} />
            </button>
          </div>
        </div>
        {!remove && (
          <div className="sf-est-templates">
            {templates.map((template) => {
              const Icon = template.unit === 'hour' ? Clock3 : icons[template.rule]
              return (
                <button
                  key={template.title}
                  type="button"
                  aria-pressed={draft.title === template.title}
                  onClick={() =>
                    edit({ ...newLine(template, units), id: draft.id, scope: draft.scope })
                  }
                >
                  <Icon size={16} /> {template.title}
                </button>
              )
            })}
          </div>
        )}
        <div className="sf-est-fields">
          <label className="sf-est-wide">
            Description
            <input
              required
              maxLength={120}
              value={draft.title}
              onChange={(e) => edit({ title: e.target.value })}
            />
          </label>
          <label>
            Scope
            <select value={draft.scope} onChange={(e) => edit({ scope: e.target.value })}>
              {calculated.missing && (
                <option value={draft.scope} disabled>
                  Choose a new scope
                </option>
              )}
              <option value="all">Entire project</option>
              <optgroup label="Rooms by floor finish">
                {Object.entries(finishes).map(([key, f]) => (
                  <option value={'finish:' + key} key={key}>
                    {f.name} · All floors
                  </option>
                ))}
              </optgroup>
              {floors.map((floor) => (
                <optgroup key={floor.id} label={floor.name || 'Unnamed floor'}>
                  <option value={'floor:' + floor.id}>All of {floor.name || 'Unnamed floor'}</option>
                  {floor.rooms.map((room) => (
                    <option key={room.id} value={'room:' + room.id}>
                      {room.name || 'Unnamed room'}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label>
            Quantity source
            <select value={draft.rule} onChange={(e) => changeRule(e.target.value)}>
              {Object.entries(rules).map(([id, rule]) => (
                <option key={id} value={id}>
                  {rule.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {manual ? 'Quantity' : 'Plan measurement'}
            {manual ? (
              <NumberField
                label="Quantity"
                value={draft.quantity}
                change={(quantity) => edit({ quantity })}
              />
            ) : (
              <span className="sf-est-linked">
                <Link2 size={15} />
                {quantity(calculated.base)} {draft.unit}
              </span>
            )}
          </label>
          <label>
            {draft.coverage || incompleteCoverage ? 'Measurement unit' : 'Billing unit'}
            <select
              value={draft.unit}
              disabled={allowedUnits.length === 1}
              onChange={(e) => edit({ unit: e.target.value, coverage: 0 })}
            >
              {allowedUnits.map((unit) => (
                <option key={unit}>{unit}</option>
              ))}
            </select>
          </label>
          <label>
            Waste (%)
            <NumberField
              label="Waste (%)"
              max={100}
              value={draft.waste}
              change={(waste) => edit({ waste })}
            />
          </label>
          <label>
            Rate ({currency} / {calculated.billUnit})
            <NumberField label="Unit rate" value={draft.rate} change={(rate) => edit({ rate })} fixed />
          </label>
          {rules[draft.rule].measure && (
            <>
              <label className="sf-est-check">
                <input
                  type="checkbox"
                  checked={!!draft.coverage || incompleteCoverage}
                  onChange={(e) => edit({ coverage: e.target.checked ? 1 : 0 })}
                />{' '}
                Price by full box
              </label>
              {(!!draft.coverage || incompleteCoverage) && (
                <label>
                  Coverage ({draft.unit} / box)
                  <NumberField
                    label="Coverage per box"
                    digits={3}
                    value={draft.coverage ?? 0}
                    change={(coverage) => edit({ coverage: coverage || null })}
                  />
                </label>
              )}
            </>
          )}
          {(draft.unit !== initial.unit || !!draft.coverage !== !!initial.coverage) &&
            draft.rate === initial.rate &&
            initial.rate > 0 && (
              <p className="sf-est-wide sf-est-alert">
                Check your rate for the new unit. Prices are not converted.
              </p>
            )}
          <label className="sf-est-check sf-est-wide">
            <input
              type="checkbox"
              checked={draft.taxable}
              onChange={(e) => edit({ taxable: e.target.checked })}
            />{' '}
            Apply sales tax to this item
          </label>
        </div>
        <div className="sf-est-preview sf-est-bar">
          {calculated.missing ? (
            <span>Choose an existing room or floor.</span>
          ) : incompleteCoverage ? (
            <span>Enter a coverage greater than zero.</span>
          ) : (
            <>
              <span>
                {amountLabel(calculated)} × {money(draft.rate)}
              </span>
              <strong>{money(calculated.amount)}</strong>
            </>
          )}
        </div>
        <div className="sf-est-actions">
          {remove && (
            <button
              type="button"
              className="sf-est-remove"
              onClick={() => (deleting ? remove() : setDeleting(true))}
            >
              <Trash2 size={15} />
              {deleting ? 'Confirm deletion' : 'Delete'}
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="sf-est-primary" disabled={!valid}>
            {remove ? 'Save changes' : 'Add item'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

function PrintedEstimate({ project, estimate, costs, money }) {
  return (
    <article className="sf-est-print">
      <div className="sf-est-bar">
        <h1>Estimate</h1>
        <div>
          <strong>{estimate.reference}</strong>
          <br />
          {estimate.issued}
        </div>
      </div>
      <div className="sf-est-parties">
        <div>
          <small>Project</small>
          <strong>{project.name}</strong>
          {project.address}
        </div>
        {project.client && (
          <div>
            <small>Prepared for</small>
            {project.client}
          </div>
        )}
        {estimate.issuer && (
          <div>
            <small>Prepared by</small>
            {estimate.issuer}
          </div>
        )}
      </div>
      <table>
        <thead>
          <tr>
            <th>Item and scope</th>
            <th>Base</th>
            <th>Waste</th>
            <th>Quantity</th>
            <th>Rate</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {costs.items.map((item) => (
            <tr key={item.id}>
              <td>
                <strong>{item.title}</strong>
                <small>
                  {item.scopeName}
                  <br />
                  {rules[item.rule].name}
                  {!!item.coverage && ' · ' + item.coverage + ' ' + item.unit + ' / box'}
                  {!item.taxable && ' · Tax exempt'}
                </small>
              </td>
              <td>{amountLabel(item, item.base, item.unit)}</td>
              <td>{item.waste}%</td>
              <td>{amountLabel(item)}</td>
              <td>{rateLabel(item.rate)}</td>
              <td>{money(item.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="sf-est-print-total">
        <div className="sf-est-bar">
          Subtotal <strong>{money(costs.subtotal)}</strong>
        </div>
        {costs.taxable !== costs.subtotal && (
          <div className="sf-est-bar">
            Taxable amount <strong>{money(costs.taxable)}</strong>
          </div>
        )}
        <div className="sf-est-bar">
          Tax ({estimate.taxRate}%) <strong>{money(costs.tax)}</strong>
        </div>
        <div className="sf-est-bar">
          <b>Total · {estimate.currency}</b>
          <strong>{money(costs.total)}</strong>
        </div>
      </div>
      {costs.missing > 0 && <p>Incomplete estimate. Some rooms or floors were removed.</p>}
      {estimate.notes && (
        <div className="sf-est-print-notes">
          <strong>Notes</strong>
          <p>{estimate.notes}</p>
        </div>
      )}
    </article>
  )
}

export default function Estimate({ project, units, update }) {
  const [editor, setEditor] = useState(null)
  const [printing, setPrinting] = useState(false)
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  // The host persists the entire project, including photos, on each update. Preview
  // typing immediately but coalesce consecutive keystrokes into one undo step.
  const [fallback] = useState(blankEstimate)
  const saved = project.estimate ?? fallback
  const [pending, setPending] = useState(null)
  const latest = useRef(null)
  const estimate = pending?.base === saved ? pending.value : saved
  const preview = (fields) => {
    latest.current = { base: saved, value: { ...estimate, ...fields } }
    setPending(latest.current)
  }
  const commit = () => {
    const edit = latest.current
    if (!edit) return
    latest.current = null
    setPending(null)
    if (edit.base === saved) update({ estimate: edit.value })
  }
  useLayoutEffect(() => {
    if (!pending) return
    if (pending.base !== saved) {
      latest.current = null
      setPending(null)
      return
    }
    const timer = setTimeout(commit, 650)
    // Let the host start its persistence effect before a reload freezes the page.
    const flush = () => {
      if (latest.current) flushSync(commit)
    }
    const hide = () => {
      if (document.hidden) flush()
    }
    window.addEventListener('beforeunload', flush)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', hide)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [pending, saved])
  useEffect(() => {
    // Both Ctrl+P and the toolbar action render the current snapshot before pagination.
    const show = () => flushSync(() => setPrinting(true))
    const hide = () => setPrinting(false)
    window.addEventListener('beforeprint', show)
    window.addEventListener('afterprint', hide)
    return () => {
      window.removeEventListener('beforeprint', show)
      window.removeEventListener('afterprint', hide)
    }
  }, [])
  const measure = useMemo(() => takeoff(project.floors), [project.floors])
  const costs = useMemo(
    () => breakdown({ ...project, estimate }, measure),
    [measure, estimate.items, estimate.taxRate],
  )
  const matching = useMemo(() => {
    const indices = []
    costs.items.forEach((item, index) => {
      if (
        !search ||
        [item.title, item.scopeName, rules[item.rule].name].some((value) =>
          value.toLowerCase().includes(search),
        )
      )
        indices.push(index)
    })
    return indices
  }, [costs.items, search])
  const money = useMemo(
    () =>
      new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: estimate.currency,
        currencyDisplay: 'narrowSymbol',
      }).format,
    [estimate.currency],
  )
  const patch = (fields) => update({ estimate: { ...estimate, ...fields } })
  const surfaces = useMemo(
    () =>
      Object.entries(finishes)
        .map(([key, finish]) => {
          const scope = 'finish:' + key,
            unit = units + '²'
          return { ...finish, key, scope, unit, area: measure({ rule: 'floor', scope, unit }).base }
        })
        .filter((s) => s.area > 0)
        .sort((a, b) => b.area - a.area),
    [measure, units],
  )
  const surfaceLine = (scope) => estimate.items.find((i) => i.scope === scope && i.rule === 'floor')
  const priceFinish = (s) => {
    const prior = surfaceLine(s.scope)
    if (prior) setEditor({ item: prior, adding: false })
    else
      setEditor({
        item: { ...newLine(templates[0], units), scope: s.scope, title: s.name + ' flooring' },
        adding: true,
      })
  }
  const close = () => setEditor(null)
  const canExport = !!costs.items.length && !costs.missing
  const save = (item) => {
    const items = editor.adding
      ? [...estimate.items, item]
      : estimate.items.map((i) => (i.id === item.id ? item : i))
    patch({ items })
    if (editor.adding) setQuery('')
    close()
  }
  const remove = () => {
    patch({ items: estimate.items.filter((item) => item.id !== editor.item.id) })
    close()
  }
  const add = (template) => setEditor({ item: newLine(template, units), adding: true })
  const duplicate = (item) =>
    setEditor({
      item: { ...item, id: uid(), title: item.title.trim().slice(0, 113) + ' (copy)' },
      adding: true,
    })
  const setCurrency = (currency) => {
    if (
      !estimate.items.some((item) => item.rate > 0) ||
      window.confirm(
        'Change currency to ' +
          currency +
          '? Existing rate numbers will stay the same. No exchange rate will be applied.',
      )
    )
      patch({ currency })
  }
  return (
    <div className="sf-est">
      <div className="sf-est-work" onBlur={commit}>
        <div className="sf-est-heading sf-est-bar">
          <div>
            <h1>Estimate</h1>
            <p>{[project.name, project.client].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="sf-est-actions">
            <button disabled={!canExport} onClick={() => downloadCSV({ ...project, estimate })}>
              <ArrowDownToLine size={16} />
              Export CSV
            </button>
            <button disabled={!canExport} onClick={printPage}>
              <Printer size={16} />
              Print / PDF
            </button>
          </div>
        </div>
        <div className="sf-est-grid">
          <div className="sf-est-stack">
            <section className="sf-est-panel">
              <div className="sf-est-bar sf-est-pad">
                <h2>
                  Line items <span className="sf-est-count">{costs.items.length}</span>
                </h2>
                <button
                  className="sf-est-primary"
                  disabled={costs.items.length >= 500}
                  onClick={() => add(templates[0])}
                >
                  <Plus size={16} />
                  Add item
                </button>
              </div>
              {costs.missing > 0 && (
                <p role="alert" className="sf-est-alert">
                  <TriangleAlert size={16} /> Some rooms or floors were removed. Reassign or delete
                  flagged items to export.
                </p>
              )}
              {(costs.items.length > 8 || query) && (
                <div className="sf-est-search">
                  <label>
                    <Search size={16} />
                    <input
                      aria-label="Filter line items"
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter by item, room or measurement"
                    />
                  </label>
                  {query && (
                    <div role="status">
                      {matching.length} of {costs.items.length} shown. Totals and exports include all
                      items.
                      <button onClick={() => setQuery('')}>Clear</button>
                    </div>
                  )}
                </div>
              )}
              {costs.items.length ? (
                <>
                  <div className="sf-est-row sf-est-labels" aria-hidden="true">
                    <span>Description</span>
                    <span>Quantity</span>
                    <span>Unit rate</span>
                    <span>Amount</span>
                  </div>
                  {matching.map((index) => {
                    const item = costs.items[index]
                    const raw = estimate.items[index]
                    const Icon = item.missing
                      ? TriangleAlert
                      : item.unit === 'hour'
                        ? Clock3
                        : icons[item.rule]
                    const open = () => setEditor({ item: raw })
                    return (
                      <div
                        className={'sf-est-row' + (item.missing ? ' sf-est-stale' : '')}
                        key={item.id}
                      >
                        <button className="sf-est-desc" onClick={open}>
                          <span className={'sf-est-glyph sf-est-' + item.rule}>
                            <Icon size={17} />
                          </span>
                          <span>
                            <b>{item.title}</b>
                            <small>
                              {item.scopeName}
                              {!item.taxable && ' · Tax exempt'}
                            </small>
                          </span>
                        </button>
                        <button
                          className="sf-est-quantity"
                          onClick={open}
                          title={rules[item.rule].name}
                          aria-label={
                            'Edit ' +
                            item.title +
                            ' quantity, ' +
                            amountLabel(item) +
                            ', ' +
                            rules[item.rule].name
                          }
                        >
                          <span>{amountLabel(item)}</span>
                          {!!item.coverage && (
                            <small>
                              {item.coverage} {item.unit} / box
                            </small>
                          )}
                          {item.waste > 0 && <small>incl. {item.waste}% waste</small>}
                        </button>
                        <label className="sf-est-rate">
                          <small>Rate</small>
                          <NumberField
                            label={item.title + ' unit rate'}
                            value={item.rate}
                            fixed
                            change={(rate) =>
                              preview({
                                items: estimate.items.map((i) =>
                                  i.id === item.id ? { ...i, rate } : i,
                                ),
                              })
                            }
                          />
                        </label>
                        <strong className="sf-est-amount">
                          {item.missing ? 'Excluded' : money(item.amount)}
                        </strong>
                        <button
                          className="sf-est-icon"
                          aria-label={'Edit ' + item.title}
                          onClick={open}
                        >
                          <Pencil size={15} />
                        </button>
                      </div>
                    )
                  })}
                  {matching.length === 0 && (
                    <div className="sf-est-empty">No line items match that filter.</div>
                  )}
                  <div className="sf-est-note">
                    <Link2 size={15} />
                    Measured quantities update with your plan. Billing units stay fixed.
                  </div>
                </>
              ) : (
                <div className="sf-est-empty">
                  <Ruler size={30} />
                  <h2>Start with your floor plan</h2>
                  <p>Choose a trade to measure from the plan, or enter your own quantity.</p>
                  <div>
                    {templates.map((t) => (
                      <button key={t.title} onClick={() => add(t)}>
                        <Plus size={14} />
                        {t.title}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
            <section className="sf-est-panel sf-est-pad">
              <label className="sf-est-notes">
                Notes and terms
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={estimate.notes}
                  onChange={(e) => preview({ notes: e.target.value })}
                  placeholder="Add inclusions, exclusions or payment terms for your client."
                />
              </label>
            </section>
          </div>
          <div className="sf-est-stack">
            <section className="sf-est-panel sf-est-summary">
              <div className="sf-est-bar">
                <h2>Summary</h2>
                <select
                  aria-label="Currency"
                  value={estimate.currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {currencies.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </div>
              <div className="sf-est-bar">
                Subtotal <b>{money(costs.subtotal)}</b>
              </div>
              {costs.taxable !== costs.subtotal && (
                <div className="sf-est-bar">
                  Taxable amount <b>{money(costs.taxable)}</b>
                </div>
              )}
              <div className="sf-est-bar">
                <label>
                  Tax{' '}
                  <NumberField
                    label="Tax rate (%)"
                    value={estimate.taxRate}
                    max={100}
                    digits={3}
                    change={(taxRate) => preview({ taxRate })}
                  />{' '}
                  %
                </label>
                <b>{money(costs.tax)}</b>
              </div>
              <div className="sf-est-grand" role="status" aria-atomic="true">
                <span>Estimated total · {estimate.currency}</span>
                <strong>{money(costs.total)}</strong>
              </div>
            </section>
            {surfaces.length > 0 && (
              <section className="sf-est-panel sf-est-pad sf-schedule">
                <h2>Floor finishes</h2>
                <p>Measured across all floors. Choose a finish to price its area or edit its rate.</p>
                {surfaces.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => priceFinish(s)}
                    disabled={!surfaceLine(s.scope) && estimate.items.length >= 500}
                    aria-label={(surfaceLine(s.scope) ? 'Edit ' : 'Price ') + s.name + ' flooring'}
                  >
                    <i
                      className={'sf-swatch ' + s.style}
                      style={{ '--base': s.color, '--seam': s.line }}
                    />
                    <span>{s.name}</span>
                    <b>
                      {s.area.toFixed(2)} {s.unit}
                    </b>
                    {surfaceLine(s.scope) ? <Pencil size={14} /> : <Plus size={15} />}
                  </button>
                ))}
              </section>
            )}
            <section className="sf-est-panel sf-est-details sf-est-pad">
              <h2>Estimate details</h2>
              <label>
                Reference
                <input
                  maxLength={48}
                  value={estimate.reference}
                  onChange={(e) => preview({ reference: e.target.value })}
                />
              </label>
              <label>
                Issue date
                <input
                  type="date"
                  min="0001-01-01"
                  max="9999-12-31"
                  value={estimate.issued}
                  onChange={(e) => preview({ issued: e.target.value })}
                />
              </label>
              <label>
                Prepared by
                <input
                  maxLength={120}
                  placeholder="Your name or company"
                  value={estimate.issuer}
                  onChange={(e) => preview({ issuer: e.target.value })}
                />
              </label>
            </section>
          </div>
        </div>
      </div>
      {editor && (
        <LineEditor
          key={editor.item.id}
          initial={editor.item}
          floors={project.floors}
          units={units}
          currency={estimate.currency}
          measure={measure}
          duplicate={editor.adding || costs.items.length >= 500 ? undefined : duplicate}
          money={money}
          save={save}
          close={close}
          remove={editor.adding ? undefined : remove}
        />
      )}
      {printing && (
        <PrintedEstimate project={project} estimate={estimate} costs={costs} money={money} />
      )}
    </div>
  )
}
