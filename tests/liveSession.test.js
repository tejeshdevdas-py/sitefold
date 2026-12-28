import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sampleScan } from '../src/sampleScan.js'
import { encodeLiveBundle } from '../src/livePayload.js'
import { createLiveSession } from '../src/liveSession.js'
import { liveProtocol, signalText } from '../src/liveRtc.js'
import { capturePreviewEvent } from '../src/livePreview.js'

const sdp =
  [
    'v=0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'a=candidate:1 1 udp 2122260223 192.168.10.2 50000 typ host generation 0',
  ].join('\r\n') + '\r\n'

class Channel extends EventTarget {
  label = liveProtocol
  readyState = 'connecting'
  bufferedAmount = 0
  sent = []

  open() {
    this.readyState = 'open'
    this.dispatchEvent(new Event('open'))
  }

  close() {
    this.readyState = 'closed'
  }

  send(value) {
    this.sent.push(value)
  }

  receive(value) {
    this.dispatchEvent(new MessageEvent('message', { data: value }))
  }
}

class Peer extends EventTarget {
  iceGatheringState = 'complete'
  channel = new Channel()

  createDataChannel() {
    return this.channel
  }

  createOffer() {
    return { type: 'offer', sdp }
  }

  setLocalDescription(description) {
    this.localDescription = description
  }

  setRemoteDescription() {}
  close() {}
}

function deliver(channel, id, source) {
  const { bytes } = encodeLiveBundle(source)
  channel.receive(JSON.stringify({ type: 'scan', id, bytes: bytes.length }))
  channel.receive(bytes.buffer)
}

test('queued transfers can be cancelled, delivered scans are deduplicated and inbox stays scoped', async () => {
  const peer = new Peer()
  const live = createLiveSession(() => peer)
  live.setScope('first project')
  assert.equal(live.publish(sampleScan), false)
  await live.createInvite()
  assert.equal(live.publish(sampleScan), false)
  const invitation = JSON.parse(live.getSnapshot().signal)
  await live.connect(signalText(invitation.session, { type: 'answer', sdp }))
  assert.equal(live.publish(sampleScan), false)
  peer.channel.open()
  assert.equal(live.getSnapshot().status, 'connected')
  assert.equal(peer.channel.sent.length, 0)
  peer.channel.bufferedAmount = 100000
  assert.equal(live.publish(sampleScan), true)
  const [queued] = live.getSnapshot().outbox
  assert.equal(queued.status, 'queued')
  live.unpublish(queued.id)
  assert.equal(live.getSnapshot().outbox.length, 0)
  assert.equal(live.publish(sampleScan), true)
  assert.equal(live.publish(sampleScan), false)

  peer.channel.bufferedAmount = 0
  peer.channel.dispatchEvent(new Event('bufferedamountlow'))
  const [sending] = live.getSnapshot().outbox
  assert.equal(sending.status, 'sending')
  peer.channel.receive(JSON.stringify({ id: sending.id, type: 'received' }))
  assert.equal(live.getSnapshot().outbox[0].status, 'received')

  const remote = { ...sampleScan, name: 'Measured by peer' }
  deliver(peer.channel, 'a'.repeat(32), remote)
  deliver(peer.channel, 'b'.repeat(32), remote)
  assert.equal(live.getSnapshot().inbox.length, 1)
  assert.equal(JSON.parse(peer.channel.sent.at(-1)).type, 'duplicate')
  assert.equal(live.publish(remote), false)
  live.end()
  assert.equal(live.getSnapshot().inbox.length, 1)
  live.setScope('second project')
  assert.equal(live.getSnapshot().inbox.length, 0)
})

test('malformed transport headers close the data connection before allocating memory', async () => {
  const peer = new Peer()
  const live = createLiveSession(() => peer)
  await live.createInvite()
  peer.channel.open()
  peer.channel.receive(JSON.stringify({ type: 'scan', id: 'a'.repeat(32), bytes: 2147483647 }))
  assert.equal(peer.channel.readyState, 'closed')
  assert.equal(live.getSnapshot().status, 'failed')
  assert.equal(live.getSnapshot().inbox.length, 0)
})

test('capture events share only throttled walls and clear the transient preview when capture ends', async () => {
  const peer = new Peer()
  const live = createLiveSession(() => peer)
  await live.createInvite()
  peer.channel.open()
  const events = new EventTarget()
  let token
  let finish
  const scan = live.captureRoom(({ livePreviewToken }) => {
    token = livePreviewToken
    return new Promise((resolve) => {
      finish = resolve
    })
  }, events)
  function report(walls, source = token) {
    events.dispatchEvent(new CustomEvent(capturePreviewEvent, { detail: { token: source, walls } }))
  }
  report([[0, 0, 1, 0]], 'ignored')
  report([[0, 0, 1.014, 0]])
  report([[0, 0, 2, 0]])
  assert.deepEqual(peer.channel.sent.map(JSON.parse), [{ type: 'preview', walls: [[0, 0, 1.01, 0]] }])
  peer.channel.receive(peer.channel.sent[0])
  assert.deepEqual(live.getSnapshot().preview, [[0, 0, 1.01, 0]])
  assert.equal(live.getSnapshot().inbox.length, 0)
  finish(sampleScan)
  assert.equal(await scan, sampleScan)
  assert.deepEqual(JSON.parse(peer.channel.sent.at(-1)), { type: 'preview-end' })
  peer.channel.receive(peer.channel.sent.at(-1))
  assert.equal(live.getSnapshot().preview, null)
  peer.channel.receive(peer.channel.sent[0])
  live.end()
  assert.equal(live.getSnapshot().preview, null)
})
