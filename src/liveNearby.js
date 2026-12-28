import { liveProtocol } from './liveRtc.js'

const bridge =
  globalThis.location?.protocol === 'file:' && globalThis.webkit?.messageHandlers?.sitefoldNearby
const eventName = 'sitefold-nearby'
export const nearbyAvailable = !!bridge

// Present native reliable messages through the same bounded, ordered channel
// interface used by the browser. At most one WK reply is in flight.
export class NearbyChannel extends EventTarget {
  label = liveProtocol
  readyState = 'connecting'
  bufferedAmount = 0
  bufferedAmountLowThreshold = 0
  tail = Promise.resolve()

  constructor(token, adapter = bridge, events = globalThis) {
    super()
    this.token = token
    this.adapter = adapter
    this.events = events
    events.addEventListener(eventName, this.receive)
  }

  receive = ({ detail }) => {
    if (detail?.token !== this.token || this.readyState === 'closed') return
    switch (detail.type) {
      case 'open':
        this.readyState = 'open'
        return this.dispatchEvent(new Event('open'))
      case 'close':
        this.detach()
        return this.dispatchEvent(new Event('close'))
      case 'error':
        return this.dispatchEvent(new ErrorEvent('error', { message: detail.message }))
      case 'data':
        if (this.readyState !== 'open' || typeof detail.value !== 'string') return
        try {
          const data = detail.binary
            ? Uint8Array.from(atob(detail.value), (c) => c.charCodeAt(0)).buffer
            : detail.value
          return this.dispatchEvent(new MessageEvent('message', { data }))
        } catch {
          return this.dispatchEvent(new ErrorEvent('error', { message: 'Invalid nearby data.' }))
        }
    }
  }

  start(action) {
    return this.adapter.postMessage({ action, token: this.token })
  }

  send(data) {
    if (this.readyState !== 'open') throw Error('The nearby device disconnected.')
    const binary = typeof data !== 'string'
    const size = binary ? data.byteLength : data.length
    this.bufferedAmount += size
    const value = binary ? btoa(String.fromCharCode(...data)) : data
    this.tail = this.tail
      .then(() =>
        this.readyState === 'open'
          ? this.adapter.postMessage({ action: 'send', token: this.token, binary, value })
          : null,
      )
      .then(() => {
        const prior = this.bufferedAmount
        this.bufferedAmount -= size
        if (
          prior > this.bufferedAmountLowThreshold &&
          this.bufferedAmount <= this.bufferedAmountLowThreshold
        )
          this.dispatchEvent(new Event('bufferedamountlow'))
      })
      .catch((error) => this.dispatchEvent(new ErrorEvent('error', { message: error.message })))
  }

  detach() {
    this.readyState = 'closed'
    this.events.removeEventListener(eventName, this.receive)
  }

  close() {
    if (this.readyState === 'closed') return
    this.detach()
    this.adapter.postMessage({ action: 'end', token: this.token }).catch(() => {})
  }
}
