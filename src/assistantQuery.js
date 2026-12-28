import { actionSubject, editQuery, isEdit, money, previewEdit } from './assistantActions.js'
import { formatted, measureContext, metrics, projectAnswer } from './assistantAnswers.js'
import {
  has,
  identify,
  labelOf,
  MAX_QUESTION,
  normalize,
  projectIndex,
  ref,
  resolveRefs,
  unique,
} from './assistantScope.js'

const unknown = {
  title: 'Try a project question',
  text: 'Ask about rooms, quantities, field notes, estimate costs or changes from a saved layout. Use a room or floor name when you can.',
}
const help = {
  title: 'Ask about this project',
  text: 'Try “What is the total floor area?”, “Compare the kitchen and living room”, “Show open field notes” or “What changed since the last visit?”.',
  detail:
    'For a preview, try “Set ceiling height to 2.8 m”, “Add a note: Verify the window width” or “Add a flooring estimate line at 48 per m²”.',
}
const noTarget = {
  title: 'Which room or floor?',
  text: 'Use a name from the current plan or ask about the entire project.',
}
const compareKinds = ['compare', 'largest', 'smallest']
const nativeKinds = [
  'measure',
  'compare',
  'largest',
  'smallest',
  'overview',
  'notes',
  'cost',
  'changes',
]
const unitIn = (words) => {
  if (/\b(imperial|feet|ft|ft2|ft3|sq ft|us units)\b/.test(words)) return 'ft'
  if (/\b(metric|metres|meters|m2|m3|sq m|si units)\b/.test(words)) return 'm'
  return null
}

function metricIn(words) {
  if (
    /\b(wall area|wall paint(?:ing)?|paintable|paint the walls|wall surface|walls to paint)\b/.test(
      words,
    )
  )
    return 'walls'
  if (/\b(ceiling area|ceiling paint)\b/.test(words)) return 'ceiling'
  if (/\b(ceiling height|height|how tall|highest|lowest|tallest|shortest ceiling)\b/.test(words))
    return 'height'
  if (/\b(baseboards?|skirting|trim)\b/.test(words)) return 'trim'
  if (/\b(perimeter|outside edge)\b/.test(words)) return 'perimeter'
  if (/\b(volume|cubic feet|cubic metres|cubic meters|m3|ft3)\b/.test(words)) return 'volume'
  if (/\b(plan dimensions|drawn dimensions|dimension lines|dimension marks)\b/.test(words))
    return 'planDimensions'
  if (/\b(dimensions|measurements|how long and wide|width and depth)\b/.test(words)) return 'dimensions'
  if (/\b(doors?|doorways?)\b/.test(words)) return 'doors'
  if (/\b(windows?)\b/.test(words)) return 'windows'
  if (/\b(passages?|archways?)\b/.test(words)) return 'passages'
  if (/\b(width|how wide)\b/.test(words)) return 'width'
  if (/\b(depth|how deep|how long)\b/.test(words)) return 'depth'
  if (/\b(furniture|fixtures|furnishings)\b/.test(words)) return 'furniture'
  if (/\b(floor (finish|material)|flooring (type|finish)|what finish)\b/.test(words)) return 'finish'
  if (
    /\b(area|square foot(?:age)?|square feet|square metres|square meters|m2|ft2|sq ft|sq m|size|how (big|large|small)|floor space|flooring|footprint)\b/.test(
      words,
    )
  )
    return 'area'
  if (
    /\b(how many|number of|count|list|show|which (?:rooms|floors|storeys|levels|stories))\b/.test(words)
  ) {
    if (/\brooms?\b/.test(words)) return 'rooms'
    if (/\b(floors?|storeys?|levels?|stories)\b/.test(words)) return 'floors'
  }
  return null
}

function searchFor(raw, category) {
  const marker =
    category === 'notes'
      ? /\b(?:notes? (?:about|mentioning|contain(?:ing)?|matching)|noted about)\s+([^?]+)\??$/i
      : /\b(?:estimate lines?(?: for| matching)|cost (?:of|for))\s+([^?]+)\??$/i
  const match = raw.match(marker)
  return match ? match[1].trim().replace(/^["“]|["”]$/g, '') : ''
}

function queryIntent(raw, words, full, previous, scope) {
  const rank = /\b(largest|biggest|most|highest|tallest|maximum|biggest footprint)\b/.test(words)
    ? 'largest'
    : /\b(smallest|fewest|least|shortest|lowest|minimum)\b/.test(words)
      ? 'smallest'
      : null
  const compare =
    /\b(compare|comparison|difference|vs|versus|bigger|larger|smaller|more than|less than)\b/.test(
      words,
    )
  const cost = /\b(estimate|quote|costs?|budget|price|pricing|subtotal|tax|total price)\b/.test(words)
  const changes =
    /\b(changed|changes|before renovation|after renovation|baseline|original layout|saved layout)\b/.test(
      full,
    ) ||
    (/\b(since|renovation|last visit)\b/.test(full) &&
      /\b(compare|difference|before|after)\b/.test(full))
  const typedRoomCount =
    scope.groups.length &&
    /\b(?:how many|number of|count|list|show)\b/.test(full) &&
    /\b(?:bedrooms|kitchens|bathrooms|offices|balconies|hallways|lounges|laundries)\b/.test(full)
  const metric =
    metricIn(words) ??
    (typedRoomCount || (scope.groups.length && metricIn(full) === 'rooms') ? 'rooms' : null)
  const unit = unitIn(full)
  const conversion = !!unit && /^(?:(?:and )?(?:in|as|to)|convert|show (?:it|that) in)\b/.test(words)
  const shortFollowup = /^(?:and|or|(?:what|how) about)\b|\b(it|that|those|them|same)\b/.test(words)
  const comparable = metric ?? (compareKinds.includes(previous?.kind) ? previous.metric : 'area')
  const wall = words.match(/\bwall (\d{1,3})\b/)?.[1]
  if (changes)
    return {
      kind: cost ? 'costChanges' : 'changes',
      latestVisit: /\b(last|latest|previous) (?:site )?visit\b/.test(full),
      namedSnapshot:
        /\bsince\b/.test(words) &&
        !/\b(before renovation|baseline|original layout|(?:last|latest|previous) (?:site )?visit|saved layout|renovation)\b/.test(
          full,
        ),
      words: full,
    }
  if (
    /\b(notes?|observations?|snags?|punch list|noted)\b/.test(words) &&
    !/^estimate notes?\b/.test(words)
  ) {
    return {
      kind: 'notes',
      search: searchFor(raw, 'notes'),
      noteStatus: words.match(/\b(open|resolved) (?:field )?(?:notes|observations)\b/)?.[1],
    }
  }
  if (conversion && previous) return { ...previous, scope: undefined, calc: undefined }
  if (rank)
    return {
      kind: rank,
      metric: comparable,
      rankFloors: /\b(which|what|largest|smallest) (?:the )?(?:floor|level|storey|story)\b/.test(words),
    }
  if (compare)
    return { kind: 'compare', metric: comparable, percent: /\b(percent|percentage)\b/.test(words) }
  if (cost)
    return {
      kind: 'cost',
      search:
        scope.groups.length || scope.project || /\b(total|subtotal|tax)\b/.test(words)
          ? ''
          : searchFor(raw, 'cost'),
    }
  if (wall && /\b(length|how (?:long|wide)|measure|measurement)\b/.test(words))
    return { kind: 'wallLength', wall: Number(wall), metric: 'perimeter' }
  if (metric)
    return {
      kind: 'measure',
      metric,
      openingWidths:
        ['doors', 'windows', 'passages'].includes(metric) && /\b(width|widths|how wide)\b/.test(words),
    }
  if (
    /\b(overview|summari[sz]e|summary|tell me about|project details|room details|floor plan|address|client)\b/.test(
      words,
    )
  )
    return { kind: 'overview' }
  if ((shortFollowup || (scope.groups.length && !words) || unit) && previous) {
    const selectionChange = scope.groups.length > 0
    if (selectionChange && compareKinds.includes(previous.kind))
      return { kind: 'measure', metric: previous.metric }
    return { ...previous, scope: undefined, calc: undefined }
  }
  if (scope.groups.length && !words) return { kind: 'overview' }
  return null
}

function mathIn(raw, previous) {
  const decimal = '(\\d{1,8}(?:[.,]\\d{1,4})?)'
  const per = /\b(?:per|at|each|covers?|cost|rate|pay|charge)\b/i.test(raw) || /[$€£₹]/.test(raw)
  const rate =
    per &&
    raw.match(
      new RegExp(
        '\\b(?:at|pay|charge|rate of)\\s+(?:(USD|EUR|GBP|CAD|AUD|INR)\\s+|([$€£₹])\\s*)?' +
          decimal +
          '(?:\\s*(?:per\\s+|/)\\s*(m²|ft²|m2|ft2|m³|ft³|m3|ft3|m|ft|each|square feet|square metres|square meters))?',
        'i',
      ),
    )
  const waste =
    raw.match(new RegExp(decimal + '\\s*%(?:\\s+(?:extra|waste))', 'i')) ??
    (previous &&
      raw.match(new RegExp('^(?:and |plus |add |with |what about )' + decimal + '\\s*%\\??$', 'i')))
  const packageSize = raw.match(
    new RegExp(
      decimal +
        '\\s*(m²|ft²|m2|ft2|m|ft|square feet|square metres|square meters)\\s*(?:per|/)\\s*(?:box|pack|package)\\b',
      'i',
    ),
  )
  if (!rate && !waste && !packageSize) return null
  return {
    rate: rate ? Number(rate[3].replace(',', '.')) : null,
    currency: rate?.[1]?.toUpperCase(),
    symbol: rate?.[2],
    rateUnit: rate?.[4],
    waste: waste ? Number(waste[1].replace(',', '.')) : 0,
    packageSize: packageSize ? Number(packageSize[1].replace(',', '.')) : null,
    packageUnit: packageSize?.[2],
  }
}

function calculation(answer, calc, context) {
  const quantity = answer.quantity
  if (!quantity)
    return {
      title: 'Choose a measurable quantity',
      text: 'Ask for one quantity, such as total floor area, before applying a rate, waste or coverage.',
    }
  const { metric, unit } = quantity
  const base = quantity.value
  if (calc.waste > 100)
    return { title: 'Check the waste allowance', text: 'Enter a percentage from 0% to 100%.' }
  if (calc.rate != null && metric === 'money')
    return {
      title: 'Choose a measured quantity for the rate',
      text: 'Try a floor area, length or count.',
    }
  const value = base * (1 + calc.waste / 100)
  if (calc.packageSize != null || calc.rate != null) {
    const power = metrics[metric]?.power
    if (calc.packageSize != null && !power)
      return {
        title: 'Choose a measured area or length',
        text: 'Use a room or floor measurement with the coverage per box.',
      }
    const declared = calc.packageUnit ?? calc.rateUnit
    const measuredIn = (declared && unitIn(normalize(declared))) || unit
    const normalized = normalize(declared)
    const expected = /(?:2|square)/.test(normalized)
      ? 2
      : /(?:3|cubic)/.test(normalized)
        ? 3
        : normalized === 'each'
          ? 0
          : 1
    if (declared && (power ?? 0) !== expected)
      return {
        title: 'Check the rate or coverage unit',
        text: 'Use an area unit for area, a length unit for length or “each” for a count.',
      }
    const count = value / (measuredIn === 'ft' && power ? 0.3048 ** power : 1)
    if (calc.packageSize != null) {
      if (!(calc.packageSize > 0)) return { title: 'Enter positive box coverage' }
      const boxes = Math.ceil((count / calc.packageSize) * (1 - 4 * Number.EPSILON))
      return {
        title: boxes + (boxes === 1 ? ' box' : ' boxes') + ' needed',
        text:
          formatted(value, metric, measuredIn) +
          ' required at ' +
          calc.packageSize +
          ' ' +
          declared +
          ' per box',
        detail: calc.waste
          ? 'Includes ' + calc.waste + '% waste. Quantity rounds up to whole boxes.'
          : 'Quantity rounds up to whole boxes.',
        sources: answer.sources,
      }
    }
    const currency = context.project.estimate.currency
    const symbols = {
      $: ['USD', 'CAD', 'AUD', 'NZD', 'SGD', 'MXN'],
      '€': ['EUR'],
      '£': ['GBP'],
      '₹': ['INR'],
    }
    if (
      (calc.currency && calc.currency !== currency) ||
      (calc.symbol && !symbols[calc.symbol]?.includes(currency))
    )
      return { title: 'Use the project currency', text: 'The current estimate uses ' + currency + '.' }
    const amount = Math.round(count * calc.rate * 100) / 100
    return {
      title: 'At that rate · ' + money(amount, currency),
      text: formatted(value, metric, measuredIn) + ' × ' + money(calc.rate, currency),
      detail:
        (calc.waste ? 'Includes ' + calc.waste + '% waste. ' : '') +
        'Before tax. This is a calculation only.',
      sources: answer.sources,
    }
  }
  return {
    title: formatted(value, metric, unit) + ' including ' + calc.waste + '% extra',
    text: 'Starting quantity · ' + formatted(base, metric, unit),
    sources: answer.sources,
  }
}

function defaultScope(request, scope, index, state, words) {
  if (scope.project) return [index.all]
  if (/\b(this|current|selected) room\b/.test(words)) return index.activeRoom ? [index.activeRoom] : []
  if (/\b(this|current|selected) (floor|level|storey)\b/.test(words))
    return index.activeFloor ? [index.activeFloor] : []
  const previous = resolveRefs(index, state.last?.scope)
  if (previous.length && /\b(it|that|those|them|same|and|how about|what about|then|also)\b/.test(words))
    return previous
  if (previous.length && (request.calc || /^(?:(?:and )?(?:in|as|to)|convert)\b/.test(words)))
    return previous
  if (
    request.kind === 'compare' &&
    state.last?.kind === 'compare' &&
    request.percent &&
    previous.length
  )
    return previous
  if (request.kind === 'edit' && request.edit?.type !== 'estimate')
    return index.activeRoom ? [index.activeRoom] : []
  if (compareKinds.includes(request.kind)) return request.kind === 'compare' ? [] : [index.all]
  if (['changes', 'costChanges'].includes(request.kind))
    return index.activeFloor ? [index.activeFloor] : []
  if (metrics[request.metric]?.room || request.kind === 'wallLength')
    return index.activeRoom ? [index.activeRoom] : []
  return [index.all]
}

function suspiciousTarget(words, request, explicit) {
  if (
    explicit ||
    ['notes', 'cost', 'changes', 'costChanges', 'overview'].includes(request.kind) ||
    request.calc
  )
    return false
  const tail = words.match(/\b(?:of|for|in|on|between|is|are) (.+)$/)?.[1]
  if (!tail) return false
  const stop =
    /\b(?:the|a|an|this|that|current|selected|room|rooms|floor|floors|level|levels|storey|storeys|it|them|total|area|wall|walls|ceiling|height|sizes?|dimensions?|width|depth|volume|doors?|windows?|furniture|feet|foot|metres?|meters?|metric|imperial|ft2?|m2?|square|cubic|do|we|you|have|combined|together|and|or|here|all|right|now|biggest|largest|smallest|tallest|shortest|highest|lowest|most|least|fewest|percent|percentage)\b/g
  return !!tail.replace(stop, '').trim()
}

function resolve(request, scope, context, state, words, selected) {
  let groups = scope.groups
  const index = context.index
  if (selected) {
    if (!groups.some((group) => group.some((e) => e.id === selected)))
      return { answer: noTarget, state }
    groups = groups.map((group) =>
      group.some((e) => e.id === selected) ? group.filter((e) => e.id === selected) : group,
    )
  }
  if (scope.badCombination)
    return {
      answer: {
        title: 'No room matches that floor',
        text: 'Check the room and floor names in the plan.',
      },
      state,
    }
  const ambiguous = groups.find((group) => group.length > 1)
  if (ambiguous) {
    return {
      answer: {
        title: 'Which ' + ambiguous[0].name + '?',
        text: 'Choose a matching place to continue.',
        choices: ambiguous.slice(0, 18).map((entry) => ({ id: entry.id, label: labelOf(entry) })),
      },
      state: {
        ...state,
        pending: { request, groups: groups.map((group) => group.map(ref)), words },
      },
    }
  }
  const entries = unique(
    groups.length ? groups.flat() : defaultScope(request, scope, index, state, words),
  )
  if (!entries.length)
    return {
      answer:
        request.kind === 'compare'
          ? {
              title: 'Choose places to compare',
              text: 'Try “Compare the kitchen and living room by floor area”.',
            }
          : noTarget,
      state,
    }
  if (request.kind === 'edit') {
    try {
      const preview = previewEdit({
        edit: request.edit,
        selection: entries,
        project: context.project,
        units: request.unit,
      })
      return {
        answer: { title: preview.name, text: 'Review the proposed change.', preview },
        state: { ...state, pending: null },
      }
    } catch (error) {
      return {
        answer: { title: 'Could not preview this edit', text: error.message },
        state: { ...state, pending: null },
      }
    }
  }
  const answer = { ...projectAnswer(request, entries, context), model: request.model }
  return {
    answer: request.calc ? calculation(answer, request.calc, context) : answer,
    state: { last: { ...request, scope: entries.map(ref) }, pending: null },
  }
}

function followChoice(full, selection, context, state) {
  if (!state.pending) return null
  const { request, groups, words } = state.pending
  const live = groups.map((group) => resolveRefs(context.index, group))
  const options = live.find((group) => group.length > 1) ?? []
  const byName = selection
    ? options.find((entry) => entry.id === selection)
    : options.filter(
        (entry) => full === normalize(labelOf(entry)) || has(full, normalize(entry.floor.name)),
      )
  const selected = Array.isArray(byName) ? byName.length === 1 && byName[0].id : byName?.id
  return selected ? resolve(request, { groups: live }, context, state, words, selected) : null
}

function modelRequest(model, scope, context, previous, words) {
  if (
    model?.status !== 'ready' ||
    !nativeKinds.includes(model.intent) ||
    !Array.isArray(model.ids) ||
    model.ids.length > 8 ||
    model.ids.some((id) => !context.index.byId.has(id))
  )
    return null
  if (['measure', ...compareKinds].includes(model.intent) && !Object.hasOwn(metrics, model.metric))
    return null
  const local = scope.groups.length > 0 || scope.project
  const groups = local
    ? scope.groups
    : unique(model.ids.map((id) => context.index.byId.get(id))).map((e) => [e])
  const referencesPrior = previous && /\b(it|those|them|that|same)\b/.test(words)
  if (
    !groups.length &&
    !scope.project &&
    !referencesPrior &&
    !/\b(all|total|overall|project|building|house|floor|floors|rooms|notes|costs?|estimate|biggest|largest|smallest|tallest)\b/.test(
      words,
    )
  )
    return null
  return {
    request: { kind: model.intent, metric: model.metric, words, model: true },
    scope: { ...scope, groups },
  }
}

export function askProject({
  question,
  project,
  floor,
  room,
  units = 'm',
  memory = {},
  selection,
  model,
}) {
  const raw = String(question ?? '')
    .slice(0, MAX_QUESTION)
    .trim()
  const full = normalize(raw)
  const context = measureContext(project, projectIndex(project, floor, room))
  const followup = followChoice(full, selection, context, memory)
  if (followup) return followup
  const state = { ...memory, pending: null }
  if (!raw || /^(help|examples|what can you do|show examples)$/.test(full))
    return { answer: help, state }
  if (selection && !followup) return { answer: noTarget, state }
  const editing = isEdit(raw) && !/^add \d+\s*%/.test(raw)
  const subject = normalize(editing ? actionSubject(raw) : raw)
  const expandKinds =
    !editing &&
    /\b(largest|biggest|most|highest|tallest|maximum|smallest|fewest|least|shortest|lowest|minimum|how many|number of|count|list)\b/.test(
      full,
    )
  const local = identify(subject, context.index, expandKinds)
  const { words } = local
  const calc = !editing && mathIn(raw, state.last)
  const unit = unitIn(full) ?? state.last?.unit ?? units
  if (editing) {
    const edit = editQuery(raw, words)
    if (!edit)
      return { answer: { title: 'Use one supported edit', text: help.detail, tool: 'design' }, state }
    const subjectOnly = subject !== full && !!subject
    if (
      (subjectOnly &&
        !local.groups.length &&
        !local.project &&
        !/^(?:the )?(?:this|current|selected) (?:room|floor)$/.test(subject)) ||
      (!local.groups.length &&
        /\b(?:in|for) (?:the )?[^ ]/.test(words) &&
        !/\b(?:in|for) (?:this|current|selected) (?:room|floor)\b/.test(words))
    )
      return { answer: noTarget, state }
    return resolve({ kind: 'edit', edit, unit }, local, context, state, words)
  }
  const rateFollowup =
    calc?.rate != null &&
    state.last?.metric &&
    /^(?:and|what if|how about)\b/i.test(raw) &&
    !local.groups.length &&
    !local.project &&
    !metricIn(words.replace(/\b(?:m[23]|ft[23]|square (?:feet|metres|meters))\b/g, ''))
  let request = rateFollowup ? { ...state.last } : queryIntent(raw, words, full, state.last, local)
  if (!request && calc) request = state.last ? { ...state.last } : { kind: 'measure', metric: 'area' }
  if (calc && request?.kind === 'cost' && metricIn(words))
    request = { ...request, kind: 'measure', metric: metricIn(words) }
  if (calc && request?.kind === 'cost' && state.last?.metric) request = { ...state.last }
  const explicit = local.groups.length > 0 || local.project
  if (request && !suspiciousTarget(words, { ...request, calc }, explicit))
    return resolve({ ...request, unit, calc }, local, context, state, words)
  const inferred = modelRequest(model, local, context, state.last, words)
  if (inferred) return resolve({ ...inferred.request, unit }, inferred.scope, context, state, words)
  return { answer: request ? noTarget : unknown, state, suggestModel: true }
}
