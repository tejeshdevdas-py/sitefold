import { breakdown } from './costing.js'

const change = (a, b) => (Math.round(b * 100) - Math.round(a * 100)) / 100

// Only the active floor changes. Reprice the entire estimate on each layout so
// project-wide packaging, taxable subtotals and rounding match the quote exactly.
export function estimateDelta(project, floor) {
  const estimate = project?.estimate
  if (!estimate?.items?.length || !floor?.baseline?.rooms) return null
  const index = project.floors.findIndex((f) => f.id === floor.id)
  if (index < 0) return null
  const floors = project.floors.slice()
  floors[index] = { id: floor.id, name: floor.name, rooms: floor.baseline.rooms }
  const before = breakdown({ estimate, floors })
  const now = breakdown(project)
  const lines = [],
    missing = []
  for (const [i, item] of now.items.entries()) {
    const saved = before.items[i]
    const { id, title, scopeName } = item
    if (saved.missing || item.missing) {
      missing.push({
        id,
        title,
        scopeName: item.missing ? saved.scopeName : scopeName,
        layout:
          saved.missing && item.missing
            ? 'both layouts'
            : saved.missing
              ? 'the saved layout'
              : 'the current layout',
      })
    } else if (item.quantity !== saved.quantity) {
      lines.push({
        id,
        title,
        scopeName,
        before: saved.quantity,
        now: item.quantity,
        unit: item.billUnit,
        delta: change(saved.amount, item.amount),
      })
    }
  }
  // A stale scope is not a zero-cost line. Withhold prices until comparable.
  const { currency } = estimate
  if (missing.length) return { currency, missing, total: null }
  lines.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
  return {
    currency,
    missing,
    lines,
    before: before.total,
    now: now.total,
    total: change(before.total, now.total),
    tax: change(before.tax, now.tax),
  }
}
