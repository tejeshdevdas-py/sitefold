import { decodeLiveBundle, encodeLiveBundle, liveRoomBundle, maxLiveBytes } from './livePayload.js'
import { gatherLocal, isLiveId, liveId, liveProtocol, readSignal, signalText } from './liveRtc.js'
import { NearbyChannel, nearbyAvailable } from './liveNearby.js'
import {
  capturePreviewEvent,
  liveWalls,
  maxPreviewMessage,
  previewInterval,
  previewTimeout,
} from './livePreview.js'

const chunkSize = 12 * 1024
const bufferLimit = 72 * 1024
const inboxLimit = 20
const outboxLimit = 24
const historyLimit = 48
const timeout = 25000
const replyWindow = 3 * 60 * 1000

const initial = {
  status: 'idle',
  inbox: [],
  outbox: [],
  error: '',
  signal: '',
  sessionCode: '',
  preview: null,
}

function entry(id, bundle) {
  return {
    id,
    bundle,
    title: bundle.scans[0].name,
    count: bundle.scans.length,
    receivedAt: Date.now(),
  }
}

function remember(map, key, value) {
  map.set(key, value)
  if (map.size > historyLimit) map.delete(map.keys().next().value)
}

export function createLiveSession(createPeer = peerConnection) {
  let state = initial
  let link = null
  let scope
  const listeners = new Set()
  const seen = new Map()
  const received = new Map()

  function getSnapshot() {
    return state
  }

  function subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  function change(patch) {
    state = { ...state, ...patch }
    listeners.forEach((listener) => listener())
  }

  function clearLink() {
    const active = link
    link = null
    if (!active) return
    clearTimeout(active.timer)
    clearTimeout(active.previewTimer)
    active.channel?.close()
    active.peer?.close()
  }

  function end() {
    clearLink()
    change({ ...initial, inbox: state.inbox })
  }

  function setScope(projectId) {
    if (scope != null && scope !== projectId) {
      clearLink()
      seen.clear()
      received.clear()
      change(initial)
    }
    scope = projectId
  }

  function fail(active, message) {
    if (active !== link) return
    clearLink()
    change({
      status: 'failed',
      signal: '',
      preview: null,
      error: message,
      outbox: state.outbox.map((item) =>
        ['queued', 'sending'].includes(item.status) ? { ...item, status: 'interrupted' } : item,
      ),
    })
  }

  function makeActive(session, role, status, peer) {
    clearLink()
    const active = { peer, session, role, queue: [], published: new Map() }
    link = active
    change({
      status,
      outbox: [],
      error: '',
      signal: '',
      sessionCode: session.slice(-6).toUpperCase(),
      preview: null,
    })
    return active
  }

  function begin(session, role) {
    const peer = createPeer()
    const active = makeActive(session, role, role === 'offer' ? 'creating' : 'joining', peer)
    peer.addEventListener('iceconnectionstatechange', () => {
      if (link !== active) return
      const current = peer.iceConnectionState
      if (['failed', 'closed'].includes(current)) {
        fail(active, 'The Wi-Fi link ended. Check both devices and pair again.')
      } else if (current === 'disconnected' && state.status === 'connected') {
        change({ status: 'reconnecting' })
        arm(active)
      } else if (['connected', 'completed'].includes(current) && state.status === 'reconnecting') {
        connected(active)
      }
    })
    return active
  }

  function arm(active, wait = timeout) {
    clearTimeout(active.timer)
    active.timer = setTimeout(
      () =>
        fail(
          active,
          'Pairing timed out. Check local network access and try a fresh invitation, or exchange files with Team.',
        ),
      wait,
    )
  }

  function connected(active) {
    if (link !== active || active.channel.readyState !== 'open') return
    clearTimeout(active.timer)
    change({ status: 'connected', error: '', signal: '' })
    pump(active)
  }

  function bind(active, channel) {
    if (link !== active || channel.label !== liveProtocol || active.channel) {
      channel.close()
      return
    }
    active.channel = channel
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = chunkSize
    channel.addEventListener('open', () => connected(active))
    channel.addEventListener('bufferedamountlow', () => pump(active))
    channel.addEventListener('message', ({ data }) => receive(active, data))
    channel.addEventListener('close', () =>
      fail(active, 'The other device disconnected. Pair again to resume sharing.'),
    )
    channel.addEventListener('error', (event) =>
      fail(
        active,
        event.message || 'The live connection was interrupted. Pair again to resume sharing.',
      ),
    )
    if (channel.readyState === 'open') connected(active)
  }

  async function createInvite() {
    const active = begin(liveId(), 'offer')
    try {
      bind(active, active.peer.createDataChannel(liveProtocol))
      const description = await gatherLocal(active.peer, await active.peer.createOffer())
      if (link !== active) return
      change({ status: 'invite', signal: signalText(active.session, description) })
    } catch (e) {
      fail(active, e.message)
    }
  }

  async function join(input) {
    const { session, description } = readSignal(input, 'offer')
    const active = begin(session, 'answer')
    try {
      active.peer.addEventListener('datachannel', ({ channel }) => bind(active, channel))
      await active.peer.setRemoteDescription(description)
      const answer = await gatherLocal(active.peer, await active.peer.createAnswer())
      if (link !== active) return
      change({ status: 'answer', signal: signalText(session, answer) })
      arm(active, replyWindow)
    } catch (e) {
      fail(active, e.message)
    }
  }

  async function connect(input) {
    const active = link
    if (!active || active.role !== 'offer' || state.status !== 'invite')
      throw Error('Create an invitation before opening a reply.')
    const { description } = readSignal(input, 'answer', active.session)
    change({ status: 'connecting' })
    arm(active)
    try {
      await active.peer.setRemoteDescription(description)
    } catch {
      fail(active, 'This reply could not open a connection. Create a fresh invitation.')
    }
  }

  async function nearby(action) {
    if (!nearbyAvailable) throw Error('Nearby pairing needs the Sitefold iPhone or iPad app.')
    const token = liveId()
    const channel = new NearbyChannel(token)
    const active = makeActive(token, 'nearby', action === 'host' ? 'nearby-host' : 'nearby-browse')
    bind(active, channel)
    try {
      await channel.start(action)
    } catch (e) {
      fail(active, e.message)
    }
  }

  async function captureRoom(read, events = globalThis) {
    const active = link
    if (!active || state.status !== 'connected') return read()
    const token = liveId()
    let updated = -Infinity
    let sent = false
    function clear() {
      if (!sent) return
      sent = false
      if (active !== link || active.channel.readyState !== 'open') return
      try {
        active.channel.send(JSON.stringify({ type: 'preview-end' }))
      } catch {
        // The receive side expires the preview if the link failed silently.
      }
    }
    function receivePreview({ detail }) {
      if (detail?.token !== token || active !== link) return
      if (detail.walls == null || (Array.isArray(detail.walls) && !detail.walls.length)) {
        clear()
        return
      }
      const now = Date.now()
      if (
        state.status !== 'connected' ||
        active.channel.bufferedAmount >= bufferLimit ||
        now - updated < previewInterval
      )
        return
      try {
        const walls = liveWalls(detail.walls)
        active.channel.send(JSON.stringify({ type: 'preview', walls }))
        updated = now
        sent = true
      } catch {
        // An unavailable preview has no effect on the original room capture.
      }
    }
    events.addEventListener(capturePreviewEvent, receivePreview)
    try {
      return await read({ livePreviewToken: token })
    } finally {
      events.removeEventListener(capturePreviewEvent, receivePreview)
      clear()
    }
  }

  function markOutgoing(id, status) {
    change({ outbox: state.outbox.map((item) => (item.id === id ? { ...item, status } : item)) })
  }

  function pump(active) {
    if (active !== link || state.status !== 'connected' || active.channel.readyState !== 'open') return
    const { channel, queue } = active
    try {
      while (queue.length && channel.bufferedAmount < bufferLimit) {
        const next = queue[0]
        if (!next.offset) {
          channel.send(JSON.stringify({ type: 'scan', id: next.id, bytes: next.bytes.length }))
          markOutgoing(next.id, 'sending')
        }
        const part = next.bytes.subarray(next.offset, next.offset + chunkSize)
        channel.send(part)
        next.offset += part.length
        if (next.offset === next.bytes.length) queue.shift()
      }
    } catch {
      fail(active, 'The Wi-Fi link was interrupted while sharing a scan.')
    }
  }

  function reply(active, id, type) {
    active.channel.send(JSON.stringify({ type, id }))
  }

  function finish(active, transfer) {
    const { id, bytes } = transfer
    active.transfer = null
    let payload
    try {
      payload = decodeLiveBundle(bytes)
    } catch {
      reply(active, id, 'rejected')
      change({ error: 'An incoming scan could not be read.' })
      return
    }
    if (received.has(id) || seen.has(payload.json) || active.published.has(payload.json)) {
      reply(active, id, 'duplicate')
      return
    }
    if (state.inbox.length >= inboxLimit) {
      reply(active, id, 'rejected')
      change({ error: 'The inbox is full. Review received scans before sharing more.' })
      return
    }
    remember(received, id, true)
    remember(seen, payload.json, true)
    change({ inbox: [...state.inbox, entry(id, payload.bundle)], error: '' })
    reply(active, id, 'received')
  }

  function receive(active, data) {
    if (active !== link) return
    try {
      if (typeof data === 'string') {
        if (data.length > maxPreviewMessage) throw Error()
        const { type, id, bytes, walls } = JSON.parse(data)
        if (type === 'preview' || type === 'preview-end') {
          clearTimeout(active.previewTimer)
          if (type === 'preview-end') {
            if (state.preview) change({ preview: null })
          } else {
            change({ preview: liveWalls(walls) })
            active.previewTimer = setTimeout(() => change({ preview: null }), previewTimeout)
          }
          return
        }
        if (data.length > 200) throw Error()
        if (!isLiveId(id)) throw Error()
        if (['received', 'duplicate', 'rejected'].includes(type)) {
          if (state.outbox.some((item) => item.id === id && item.status === 'sending'))
            markOutgoing(id, type)
          return
        }
        if (
          type !== 'scan' ||
          active.transfer ||
          !Number.isInteger(bytes) ||
          bytes < 1 ||
          bytes > maxLiveBytes
        )
          throw Error()
        active.transfer = { id, bytes: new Uint8Array(bytes), offset: 0 }
        return
      }
      const transfer = active.transfer
      if (
        !(data instanceof ArrayBuffer) ||
        !transfer ||
        !data.byteLength ||
        data.byteLength > chunkSize ||
        transfer.offset + data.byteLength > transfer.bytes.length
      )
        throw Error()
      transfer.bytes.set(new Uint8Array(data), transfer.offset)
      transfer.offset += data.byteLength
      if (transfer.offset === transfer.bytes.length) finish(active, transfer)
    } catch {
      fail(active, 'The other device sent invalid live scan data. Pair again to resume sharing.')
    }
  }

  function publish(value) {
    const active = link
    if (!active || !['connected', 'reconnecting'].includes(state.status)) return false
    try {
      const { bundle, bytes, json } = encodeLiveBundle(value)
      if (active.published.has(json) || seen.has(json)) return false
      const pending = state.outbox.filter((item) => ['queued', 'sending'].includes(item.status))
      if (pending.length >= outboxLimit)
        throw Error('The live queue is full. Remove a queued scan or let transfers finish.')
      const id = liveId()
      active.queue.push({ id, bytes, json, offset: 0 })
      remember(active.published, json, id)
      const outbox = [...state.outbox, { id, title: bundle.scans[0].name, status: 'queued' }]
      const finished = outbox.findIndex((item) => !['queued', 'sending'].includes(item.status))
      if (outbox.length > outboxLimit && finished >= 0) outbox.splice(finished, 1)
      change({ outbox, error: '' })
      pump(active)
      return true
    } catch (e) {
      change({ error: 'Could not share this capture. ' + e.message })
      return false
    }
  }

  function publishRooms(rooms, options) {
    if (!link) return false
    try {
      return publish(liveRoomBundle(rooms, options))
    } catch (e) {
      change({ error: 'Could not share this capture. ' + e.message })
      return false
    }
  }

  function discard(id) {
    if (state.inbox.some((item) => item.id === id))
      change({ inbox: state.inbox.filter((item) => item.id !== id) })
  }

  function unpublish(id) {
    const index = link?.queue.findIndex((item) => item.id === id && item.offset === 0)
    if (index == null || index < 0) return
    const [item] = link.queue.splice(index, 1)
    link.published.delete(item.json)
    change({ outbox: state.outbox.filter((item) => item.id !== id) })
  }

  return {
    getSnapshot,
    subscribe,
    createInvite,
    join,
    connect,
    nearby,
    captureRoom,
    end,
    setScope,
    publish,
    publishRooms,
    discard,
    accept: discard,
    unpublish,
  }
}

function peerConnection() {
  if (typeof globalThis.RTCPeerConnection !== 'function')
    throw Error('Live scan needs a browser with local WebRTC data connections.')
  return new RTCPeerConnection({ iceServers: [] })
}
