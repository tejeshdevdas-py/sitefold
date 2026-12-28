export const liveProtocol = 'sitefold-live'
const version = 1
const maxSignal = 32000
export const isLiveId = (id) => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)

export function liveId() {
  const random = globalThis.crypto.getRandomValues(new Uint8Array(16))
  return Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function localAddress(address) {
  if (/^[a-f0-9-]{8,}\.local\.?$/i.test(address)) return true
  if (/^(::1$|fe[89ab]|f[cd])[0-9a-f:.%]*$/i.test(address)) return true
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return false
  const octets = address.split('.').map(Number)
  if (octets.some((octet) => octet > 255)) return false
  const [a, b] = octets
  return (
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

function validCandidate(line) {
  const [, component, protocol, , address, port, typ, kind] = line.split(/\s+/)
  return (
    component === '1' &&
    /^(udp|tcp)$/i.test(protocol) &&
    localAddress(address) &&
    /^\d{1,5}$/.test(port) &&
    Number(port) > 0 &&
    Number(port) <= 65535 &&
    typ === 'typ' &&
    kind === 'host'
  )
}

function localSdp(sdp, filter = false) {
  if (typeof sdp !== 'string' || sdp.length > maxSignal) throw Error('Invalid pairing description.')
  const lines = sdp.split(/\r?\n/).filter(Boolean)
  const media = lines.filter((line) => line.startsWith('m='))
  if (lines[0] !== 'v=0' || media.length !== 1 || !media[0].startsWith('m=application '))
    throw Error('Pairing requires a Sitefold data connection.')
  const candidates = lines.filter((line) => line.startsWith('a=candidate:'))
  const keep = candidates.filter(validCandidate)
  if (!keep.length || keep.length > 32 || (!filter && keep.length !== candidates.length))
    throw Error(
      'No usable local Wi-Fi address. Connect both devices to the same network and try again.',
    )
  return (
    lines.filter((line) => !line.startsWith('a=candidate:') || validCandidate(line)).join('\r\n') +
    '\r\n'
  )
}

export function signalText(session, description) {
  return JSON.stringify({
    protocol: liveProtocol,
    version,
    session,
    description: { type: description.type, sdp: localSdp(description.sdp, true) },
  })
}

export function readSignal(value, type, session) {
  let packet
  try {
    if (typeof value !== 'string' || value.length > maxSignal) throw Error()
    packet = JSON.parse(value)
  } catch {
    throw Error('Open a Sitefold pairing file or paste its complete text.')
  }
  if (
    packet?.protocol !== liveProtocol ||
    packet.version !== version ||
    !isLiveId(packet.session) ||
    packet.description?.type !== type
  )
    throw Error(type === 'offer' ? 'Choose a Sitefold invitation.' : 'Choose a Sitefold reply.')
  if (session && packet.session !== session)
    throw Error('This reply belongs to a different invitation.')
  return {
    session: packet.session,
    description: { type, sdp: localSdp(packet.description.sdp) },
  }
}

export async function gatherLocal(peer, description) {
  await peer.setLocalDescription(description)
  if (peer.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timeout)
        peer.removeEventListener('icegatheringstatechange', check)
        resolve()
      }
      const check = () => {
        if (peer.iceGatheringState === 'complete') finish()
      }
      const timeout = setTimeout(finish, 6500)
      peer.addEventListener('icegatheringstatechange', check)
      check()
    })
  }
  return peer.localDescription
}
