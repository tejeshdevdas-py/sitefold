import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NearbyChannel } from '../src/liveNearby.js'

const emit = (events, detail) => events.dispatchEvent(new CustomEvent('sitefold-nearby', { detail }))

test('native adapter keeps text and binary messages ordered and filters other sessions', async () => {
  const calls = []
  const events = new EventTarget()
  const channel = new NearbyChannel(
    'own-token',
    {
      postMessage: async (message) => calls.push(message),
    },
    events,
  )
  let low = 0
  const received = []
  channel.bufferedAmountLowThreshold = 2
  channel.addEventListener('bufferedamountlow', () => low++)
  channel.addEventListener('message', ({ data }) => received.push(data))
  await channel.start('host')
  emit(events, { token: 'other-token', type: 'open' })
  assert.equal(channel.readyState, 'connecting')
  emit(events, { token: 'own-token', type: 'open' })
  assert.equal(channel.readyState, 'open')
  channel.send('start')
  channel.send(Uint8Array.from([0, 10, 255]))
  assert.equal(channel.bufferedAmount, 8)
  await channel.tail
  assert.deepEqual(
    calls.map(({ action }) => action),
    ['host', 'send', 'send'],
  )
  assert.equal(calls[1].value, 'start')
  assert.equal(calls[2].value, 'AAr/')
  assert.equal(low, 1)
  assert.equal(channel.bufferedAmount, 0)
  emit(events, { token: 'other-token', type: 'data', value: 'Ignore' })
  emit(events, { token: 'own-token', type: 'data', binary: true, value: 'AAr/' })
  assert.deepEqual(
    received.map((data) => Array.from(new Uint8Array(data))),
    [[0, 10, 255]],
  )
  channel.close()
  assert.equal(channel.readyState, 'closed')
  assert.equal(calls.at(-1).action, 'end')
})
