import { nativeShare } from './native.js'
let db
// Track only the revision observed by this tab. Once a different tab edits or
// deletes the project, require an explicit reload or a backup before proceeding.
const revisions = new Map()
const opened = new WeakSet()
function connect() {
  if (!db)
    db = new Promise((resolve, reject) => {
      const req = indexedDB.open('sitefold-local', 2)
      req.onupgradeneeded = (e) => {
        const store = req.result.createObjectStore('library', { keyPath: 'id' })
        if (!e.oldVersion) {
          req.result.createObjectStore('projects', { keyPath: 'id' })
          return
        }
        const cursor = req.transaction.objectStore('projects').openCursor()
        cursor.onsuccess = () => {
          const row = cursor.result
          if (!row) return
          const { id, name, modified } = row.value
          store.put({ id, name, modified })
          row.continue()
        }
      }
      req.onblocked = () => reject(Error('Close other Sitefold windows to finish upgrading.'))
      req.onsuccess = () => {
        const connection = req.result
        connection.onversionchange = () => {
          connection.close()
          db = undefined
        }
        resolve(connection)
      }
      req.onerror = () => reject(req.error)
    })
  return db
}
export async function projects() {
  const connection = await connect()
  return new Promise((resolve, reject) => {
    // Keep photos in IndexedDB until their project is actually opened.
    const request = connection.transaction('library').objectStore('library').getAll()
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.modified - a.modified))
    request.onerror = () => reject(request.error)
  })
}
export async function fetchProject(entry) {
  if (entry.floors) return entry
  const connection = await connect()
  return new Promise((resolve, reject) => {
    const request = connection.transaction('projects').objectStore('projects').get(entry.id)
    request.onsuccess = () => {
      const current = request.result
      if (!current) return reject(Error('Missing project'))
      revisions.set(current.id, current.modified)
      opened.add(current)
      resolve(current)
    }
    request.onerror = () => reject(request.error)
  })
}
export async function persist(p, remove = false) {
  if (!remove && opened.delete(p)) return
  const connection = await connect()
  return new Promise((resolve, reject) => {
    const tx = connection.transaction(['projects', 'library'], 'readwrite')
    const s = tx.objectStore('projects')
    const files = tx.objectStore('library')
    let modified
    const request = files.get(p.id)
    request.onsuccess = () => {
      const prior = request.result?.modified
      if (prior !== revisions.get(p.id)) {
        reject(Error('Project changed in another tab. Save a backup and reload.'))
        tx.abort()
        return
      }
      if (remove) {
        s.delete(p.id)
        files.delete(p.id)
      } else {
        modified = Math.max(Date.now(), (prior || 0) + 1)
        s.put({ ...p, modified })
        files.put({ id: p.id, name: p.name, modified })
      }
    }
    tx.oncomplete = () => {
      if (remove) revisions.delete(p.id)
      else revisions.set(p.id, modified)
      resolve()
    }
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
  })
}
export function download(blob, name) {
  const filename = name.replace(/[\\/:*?"<>|]/g, '-')
  if (nativeShare(blob, filename)) return
  const link = document.createElement('a')
  link.download = filename
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
export async function photo(file) {
  if (!file || file.size > 30000000) throw Error('Choose a photo under 30 MB.')
  const b = await createImageBitmap(file)
  const k = Math.min(1, 1700 / Math.max(b.width, b.height))
  const c = document.createElement('canvas')
  c.width = Math.round(k * b.width)
  c.height = Math.round(k * b.height)
  c.getContext('2d').drawImage(b, 0, 0, c.width, c.height)
  b.close()
  return c.toDataURL('image/jpeg', 0.84)
}
