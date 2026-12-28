import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeLiveBundle, encodeLiveBundle, liveRoomBundle, maxLiveBytes } from '../src/livePayload.js'
import { packScans } from '../src/scanBundle.js'
import { sampleScan } from '../src/sampleScan.js'
import { parseLidar } from '../src/lidar.js'
import { rect } from '../src/geometry.js'
import { item, room } from '../src/model.js'
import { readSignal, signalText } from '../src/liveRtc.js'

test('live bundles preserve measurements and camera context while stripping unrelated data', () => {
  const raw = {
    ...sampleScan,
    name: 'Atelier / 屋根',
    camera: {
      method: 'motion',
      heightMeasured: true,
      heightEntered: false,
      scaled: false,
      guided: true,
      residual: 0.04,
      photo: 'private photo',
    },
    floors: [sampleScan.floors[0].map((p) => ({ ...p, photo: 'private photo' }))],
    notes: [{ text: 'private note' }],
    objects: [
      { ...sampleScan.objects[0], note: 'private note' },
      { ...sampleScan.objects[0], type: 'unknown' },
    ],
  }
  const { bundle, bytes, json } = encodeLiveBundle(raw)
  assert.equal(bundle.scans[0].name, raw.name)
  assert.deepEqual(bundle.scans[0].floors, sampleScan.floors)
  assert.deepEqual(bundle.scans[0].objects, [sampleScan.objects[0]])
  assert.equal(bundle.scans[0].camera.residual, 0.04)
  assert.doesNotMatch(json, /private/)
  assert.deepEqual(decodeLiveBundle(bytes).bundle, bundle)
})

test('editor rooms become geometric scans with their common origin and no project content', () => {
  const captured = {
    ...room('other', rect(4, 2, 5, 6), 'Workshop'),
    openings: [{ type: 'door', edge: 0, t: 0.5, width: 0.85 }],
    items: [item('stairs', 6.5, 4), item('sofa', 7, 5)],
    notes: [{ title: 'Private survey', text: 'Private text' }],
  }
  const { bundle, json } = encodeLiveBundle(liveRoomBundle([captured]))
  const imported = parseLidar(bundle.scans[0], { world: true }).room
  assert.deepEqual(imported.points, captured.points)
  assert.ok(Math.abs(imported.openings[0].width - captured.openings[0].width) < 1e-8)
  assert.deepEqual(
    imported.items.map((o) => o.type),
    ['stairs'],
  )
  assert.doesNotMatch(json, /Private|sofa/)
})

test('live input rejects duplicate, malformed and oversized transfers', () => {
  assert.throws(() => encodeLiveBundle(packScans([sampleScan, sampleScan])), /same scan/)
  assert.throws(() => encodeLiveBundle({ ...sampleScan, walls: undefined }), /Invalid scan geometry/)
  assert.throws(
    () => encodeLiveBundle({ ...sampleScan, floors: [[{ x: 0, y: Infinity }]] }),
    /Invalid scan measurement/,
  )
  assert.throws(() => decodeLiveBundle(new Uint8Array(maxLiveBytes + 1)), /size/)
  assert.throws(() => decodeLiveBundle(Uint8Array.from([0xc3, 0x28])), /encoded data/)
})

const session = '3ea5d231a9fa4dea874b427c321abc9e'
const local = 'a=candidate:1 1 udp 2122260223 192.168.10.2 50000 typ host generation 0'
const publicHost = 'a=candidate:2 1 udp 2122260223 8.8.8.8 50001 typ host generation 0'
const sdp = (candidate, media = 'application') =>
  ['v=0', 'm=' + media + ' 9 UDP/DTLS/SCTP webrtc-datachannel', candidate].join('\r\n') + '\r\n'

test('pairing packets preserve local candidates and bind replies to their invitation', () => {
  const offer = signalText(session, { type: 'offer', sdp: sdp(local + '\r\n' + publicHost) })
  assert.equal(readSignal(offer, 'offer').session, session)
  assert.doesNotMatch(offer, /8\.8\.8\.8/)
  const answer = signalText(session, { type: 'answer', sdp: sdp(local) })
  assert.equal(readSignal(answer, 'answer', session).description.sdp, sdp(local))
  assert.throws(() => readSignal(answer, 'answer', 'a'.repeat(32)), /different invitation/)
  const unsafe = JSON.parse(offer)
  unsafe.description.sdp = sdp(publicHost)
  assert.throws(() => readSignal(JSON.stringify(unsafe), 'offer'), /local Wi-Fi address/)
  assert.throws(
    () => signalText(session, { type: 'offer', sdp: sdp(local, 'video') }),
    /data connection/,
  )
})
