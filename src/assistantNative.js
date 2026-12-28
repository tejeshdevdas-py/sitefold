import { has, MAX_QUESTION, normalize, projectIndex } from './assistantScope.js'

const bridge =
  globalThis.location?.protocol === 'file:' && globalThis.webkit?.messageHandlers?.sitefoldAssistant
const statuses = new Set(['ready', 'unsupported', 'disabled', 'unavailable', 'failed'])

export async function nativeAssistantStatus() {
  if (!bridge) return 'web'
  try {
    const reply = await bridge.postMessage({ type: 'status' })
    return statuses.has(reply?.status) ? reply.status : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

function nativeRequest(question, memory, project, floor, room) {
  const index = projectIndex(project, floor, room)
  const text = normalize(question)
  const prior = new Set(memory.last?.scope?.map(({ id }) => id))
  const score = (entry) => {
    const name = normalize(entry.name)
    if (has(text, name)) return 8
    if (prior.has(entry.id)) return 6
    if (entry.id === room?.id) return 4
    if (name.split(' ').some((part) => part.length > 3 && has(text, part))) return 3
    return entry.floor.id === floor?.id ? 2 : 1
  }
  const candidates = [...index.floors, ...index.rooms]
    .map((entry) => ({ entry, rank: score(entry) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 30)
    .map(({ entry }, i) => ({
      realId: entry.id,
      place: {
        id: 'p' + (i + 1),
        name: entry.name.slice(0, 80),
        kind: entry.type,
        ...(entry.type === 'room' && { floor: (entry.floor.name || 'Unnamed floor').slice(0, 80) }),
      },
    }))
  const names = candidates.filter(({ realId }) => prior.has(realId)).map(({ place }) => place.id)
  const previous = memory.last
    ? [memory.last.kind, memory.last.metric, ...names].filter(Boolean).join(' ')
    : ''
  return {
    packet: {
      type: 'intent',
      question: question.slice(0, MAX_QUESTION),
      previous,
      candidates: candidates.map(({ place }) => place),
    },
    byAlias: new Map(candidates.map(({ realId, place }) => [place.id, realId])),
  }
}

export async function nativeAssistantIntent({ question, memory, project, floor, room }) {
  if (!bridge) return null
  const { packet, byAlias } = nativeRequest(question, memory, project, floor, room)
  let timer
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), 8500)
    })
    const reply = await Promise.race([bridge.postMessage(packet), timeout])
    if (
      reply?.status !== 'ready' ||
      !Array.isArray(reply.ids) ||
      reply.ids.length > 8 ||
      reply.ids.some((id) => !byAlias.has(id)) ||
      typeof reply.intent !== 'string' ||
      typeof reply.metric !== 'string'
    )
      return null
    return {
      status: 'ready',
      intent: reply.intent,
      metric: reply.metric,
      ids: reply.ids.map((id) => byAlias.get(id)),
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
