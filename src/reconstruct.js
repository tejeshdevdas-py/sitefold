import { surveyInput } from './surveyMesh.js'
import { readExterior } from './exterior.js'

export const engine = () => document.querySelector('meta[name="sitefold-engine"]')?.content

export function photoBatch(files, floors, quality) {
  if (files.length < 6 || files.length > 120) throw Error('Choose 6 to 120 overlapping photos.')
  const photos = files.map((file) => {
    if (!file.size || file.size > 48 * 1024 ** 2) throw Error('Use nonempty photos up to 48 MB each.')
    const side = file.name
      .toLowerCase()
      .split(/[^a-z]+/)
      .find((s) => ['front', 'left', 'right', 'back', 'rear'].includes(s))
    return { size: file.size, side }
  })
  const info = new TextEncoder().encode(
    JSON.stringify({ floors: surveyInput(floors), photos, quality }),
  )
  const header = new DataView(new ArrayBuffer(4))
  header.setUint32(0, info.byteLength, true)
  const body = new Blob([header, info, ...files], { type: 'application/octet-stream' })
  if (body.size > 1536 * 1024 ** 2) throw Error('Choose a smaller set, up to 1.5 GB in total.')
  return body
}

export async function reconstruct(files, floors, quality, progress, signal) {
  if (!engine() || location.hostname !== '127.0.0.1')
    throw Error('Open the desktop engine to process photos.')
  const response = await fetch('/reconstruct', {
    method: 'POST',
    signal,
    headers: { 'X-Sitefold-Session': engine() },
    body: photoBatch(files, floors, quality),
  })
  if (response.status === 409)
    throw Error('A reconstruction is already running. Wait for it to finish.')
  if (!response.ok) throw Error('Reload the local editor and try again.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let line = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    line += value
    let at
    while ((at = line.indexOf('\n')) !== -1) {
      const event = JSON.parse(line.slice(0, at))
      line = line.slice(at + 1)
      if (event.error) throw Error(event.error)
      if (event.progress) progress(event.progress)
      if (event.mesh) return readExterior(event.mesh)
    }
  }
  throw Error('The local engine stopped. Check the terminal and retry.')
}
