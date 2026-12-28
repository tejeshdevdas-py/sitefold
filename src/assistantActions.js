import { compareLayouts } from './comparison.js'
import { lineCost, newLine, rules } from './costing.js'
import { finishes, roomFinish } from './finishes.js'
import { areaText, freePin, lengthText, uid } from './geometry.js'
import { replace } from './operations.js'
import { interpret } from './proposals.js'
import { normalize, scopeLabel } from './assistantScope.js'

const editStart =
  /^(?:(?:please|preview|propose|could you|can you|would you)\s+)*(?:set|change|use|apply|replace|add|create|move|shift|clear|remove|empty|furnish|rename|delete)\b/i
export const isEdit = (text) => editStart.test(text)
const price = '(\\d{1,7}(?:[.,]\\d{1,2})?)'
const estimateSyntax = new RegExp(
  '^\\s*(?:please\\s+)?(?:add|create)\\s+(?:an?\\s+)?(flooring|wall paint(?:ing)?|ceiling paint(?:ing)?|baseboards?|trim)\\s+(?:estimate line|line item)' +
    '(?:\\s+(?:for|in)\\s+(.+?))?\\s+at\\s+(?:([a-z]{3})\\s+|([$€£₹])\\s*)?' +
    price +
    '(?:\\s*(?:/|per\\s+)\\s*(m²|ft²|m2|ft2|sq\\.?\\s*ft|sq\\.?\\s*m|m|ft))?' +
    '(?:\\s+with\\s+(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%\\s+waste)?\\s*[.!]?\\s*$',
  'i',
)
const noteSyntax =
  /^(?:please\s+)?(?:add|create)\s+(?:a\s+)?(?:field\s+)?note(?:\s+(?:in|for|to)\s+([^:]+?))?\s*:\s*([\s\S]+)$/i
const measure = /(-?\d+(?:[.,]\d+)?)\s*(cm|mm|metres?|meters?|m|feet|ft|inches|in)\b/gi
const numeric = (value) => Number(value?.replace(',', '.'))
const commandWords = new Set(
  (
    'please preview propose could can would you set change use replace add create move shift clear remove empty furnish ' +
    'the a an room this current selected for in on of with at to by from floor flooring finish material ceiling height ' +
    'wall window door passage inward inwards outward outwards furniture furnishings movable ' +
    'cm mm metre metres meter meters m foot feet ft inch inches ' +
    Object.keys(finishes).join(' ')
  ).split(' '),
)

export function editQuery(raw, words) {
  const note = noteSyntax.exec(raw)
  if (note?.[2].trim()) return { type: 'note', text: note[2].trim() }
  const estimate = estimateSyntax.exec(raw)
  if (estimate) {
    const [, item, , currency, symbol, rate, unit, waste] = estimate
    const title = normalize(item)
    const rule = title.startsWith('wall')
      ? 'walls'
      : title.startsWith('ceiling')
        ? 'ceiling'
        : /baseboard|trim/.test(title)
          ? 'trim'
          : 'floor'
    return {
      type: 'estimate',
      title,
      rule,
      rate: numeric(rate),
      currency,
      symbol,
      unit,
      waste: waste ? numeric(waste) : 0,
    }
  }
  const sizes = [...raw.replace(/\bwall\s*#?\d+\b/gi, ' ').matchAll(measure)]
  if (sizes.length > 1) return null
  const size = sizes[0]?.[0]
  const skeleton = normalize(size ? ' ' + words + ' ' : words)
    .replace(size ? normalize(size) : /$^/, '')
    .replace(/\bwall \d{1,3}\b/g, 'wall')
  if (
    skeleton
      .split(' ')
      .filter(Boolean)
      .some((word) => !commandWords.has(word))
  )
    return null
  const target = Object.keys(finishes).filter((value) => words.split(' ').includes(value))
  const wall = words.match(/\bwall (\d{1,3})\b/)?.[1]
  const fixtures = words.match(/\b(window|door|passage)\b/g) ?? []
  const material = /\b(flooring|finish|material)\b/.test(words)
  const ceiling = /\b(ceiling|height)\b/.test(words)
  const furniture = /\b(furniture|furnishings|furnish)\b/.test(words)
  const directions = words.match(/\b(inward|outward|inwards|outwards)\b/g) ?? []
  if (
    material &&
    !ceiling &&
    !furniture &&
    !wall &&
    !fixtures.length &&
    !size &&
    target.length === 1 &&
    /\b(use|set|change|replace)\b/.test(words)
  )
    return { type: 'design', command: 'Use ' + target[0] + ' flooring' }
  if (
    ceiling &&
    !material &&
    !furniture &&
    !wall &&
    !fixtures.length &&
    size &&
    /\b(set|change)\b/.test(words)
  )
    return { type: 'design', command: 'Set ceiling height to ' + size }
  if (wall && !ceiling && !material && !furniture) {
    if (fixtures.length === 1 && /\b(add|create)\b/.test(words))
      return {
        type: 'design',
        command: 'Add ' + fixtures[0] + ' to wall ' + wall + (size ? ' ' + size : ''),
      }
    if (
      !fixtures.length &&
      /\b(move|shift)\b/.test(words) &&
      directions.length === 1 &&
      size &&
      !size.startsWith('-')
    )
      return { type: 'design', command: 'Move wall ' + wall + ' ' + size + ' ' + directions[0] }
  }
  if (
    furniture &&
    !material &&
    !ceiling &&
    !wall &&
    !size &&
    !fixtures.length &&
    !/\b(clear|remove|empty) (?:the )?[^ ]+ (?:from|in)\b/.test(skeleton) &&
    !target.length
  ) {
    if (/\b(clear|remove|empty)\b/.test(words)) return { type: 'design', command: 'Clear furniture' }
    if (/\bfurnish\b/.test(words)) return { type: 'design', command: 'Furnish room' }
  }
  return null
}

export function actionSubject(raw) {
  const note = noteSyntax.exec(raw)
  if (note) return note[1] ?? ''
  const estimate = estimateSyntax.exec(raw)
  if (estimate) return estimate[2] ?? ''
  return raw
}

const symbols = {
  USD: '$',
  CAD: '$',
  AUD: '$',
  NZD: '$',
  SGD: '$',
  MXN: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
}

function estimatePreview(edit, selection, project, units) {
  if (selection.length !== 1) throw Error('Choose a single room, floor or the entire project.')
  if (project.estimate.items.length >= 500) throw Error('This estimate has reached its line limit.')
  const [entry] = selection
  const currency = project.estimate.currency
  if (
    (edit.currency && edit.currency.toUpperCase() !== currency) ||
    (edit.symbol && edit.symbol !== symbols[currency])
  )
    throw Error('Use the estimate currency, ' + currency + '.')
  if (!(edit.rate > 0) || edit.waste > 100)
    throw Error('Enter a positive rate and waste between 0% and 100%.')
  const unit = edit.unit
    ?.toLowerCase()
    .replace(/^sq\.?\s*/, '')
    .replace(/2$/, '²')
  const areaRule = rules[edit.rule].units[0] === 'm²'
  const requestedUnit = edit.unit && /^sq/i.test(edit.unit) ? unit + '²' : unit
  if (requestedUnit && !rules[edit.rule].units.includes(requestedUnit))
    throw Error('Use ' + (areaRule ? 'm² or ft²' : 'm or ft') + ' for this line.')
  const line = newLine(
    {
      title: edit.title[0].toUpperCase() + edit.title.slice(1),
      rule: edit.rule,
      waste: edit.waste,
      unit: requestedUnit,
    },
    units,
  )
  line.scope = entry.type === 'project' ? 'all' : entry.type + ':' + entry.id
  line.rate = edit.rate
  const cost = lineCost(project.floors, line)
  return {
    kind: 'estimate',
    name: 'Add ' + line.title + ' to estimate',
    line,
    details: [
      cost.scopeName,
      cost.base + ' ' + line.unit + ' measured · ' + line.waste + '% waste',
      cost.quantity + ' ' + line.unit + ' × ' + money(line.rate, currency),
      money(cost.amount, currency) + ' before tax',
    ],
  }
}

export function money(value, currency) {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
  }).format(value)
}

export function previewEdit({ edit, selection, project, units }) {
  if (edit.type === 'estimate') return estimatePreview(edit, selection, project, units)
  const [entry] = selection
  if (selection.length !== 1 || entry.type !== 'room') throw Error('Choose one room for this edit.')
  const { floor, room } = entry
  if (edit.type === 'note') {
    if (room.notes.length >= 300) throw Error('This room has reached its note limit.')
    const note = {
      ...freePin(room),
      id: uid(),
      title: 'Field observation',
      text: edit.text,
      status: 'Open',
      photo: '',
    }
    return {
      kind: 'floor',
      name: 'Add field note',
      floor: { ...floor, rooms: replace(floor.rooms, { ...room, notes: [...room.notes, note] }) },
      details: [scopeLabel(selection), edit.text],
    }
  }
  const option = interpret(edit.command, floor, room)
  const { rooms } = compareLayouts(floor, option.floor)
  if (!rooms.length) throw Error('The plan already matches that request.')
  const details = rooms.map(({ after, before, changes, items, openings, beforeArea, afterArea }) => {
    const bits = []
    if (beforeArea !== afterArea)
      bits.push(areaText(beforeArea, units) + ' → ' + areaText(afterArea, units))
    if (changes.includes('height'))
      bits.push(lengthText(before.height, units) + ' → ' + lengthText(after.height, units) + ' ceiling')
    if (changes.includes('finish'))
      bits.push(finishes[roomFinish(before)].name + ' → ' + finishes[roomFinish(after)].name)
    if (items.length)
      bits.push(items.length + ' furniture ' + (items.length === 1 ? 'change' : 'changes'))
    if (openings.length)
      bits.push(openings.length + ' opening ' + (openings.length === 1 ? 'change' : 'changes'))
    return (after ?? before).name + ' · ' + (bits.join(' · ') || changes.join(', '))
  })
  if (option.cost != null)
    details.push(money(option.cost, project.estimate.currency) + ' illustrative furniture allowance')
  return { kind: 'floor', name: option.name, floor: option.floor, details }
}
