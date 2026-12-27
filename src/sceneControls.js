import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildWorld } from './sceneWorld.js'
import { entrance, inside, navigable } from './sceneGeometry.js'

const clamp = T.MathUtils.clamp
const movement = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

export function mountScene(canvas, rooms, walls, extent, report) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: true })
  if (!context) return null
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  // Lighting and geometry are static while the viewer moves.
  renderer.shadowMap.autoUpdate = false
  const world = buildWorld(rooms, walls, extent)
  const { w, d, cx, cy } = extent
  const distance = Math.max(6, Math.hypot(w, d))
  const top = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, distance * 10)
  const eye = new T.PerspectiveCamera(73, 1, 0.028, distance * 4)
  const controls = new OrbitControls(top, canvas)
  controls.maxPolarAngle = Math.PI * 0.495
  controls.minPolarAngle = 0.025
  controls.minZoom = 0.36
  controls.maxZoom = 12
  controls.rotateSpeed = 0.75
  let walk = false
  let fullHeight = false
  let active = rooms[0]
  let pose = { x: 0, y: 0, yaw: 0 }
  let pitch = -0.16
  let frame = 0
  let lastWidth = 0
  let lastHeight = 0
  let lastTime = 0
  const keys = new Set()
  const entrances = new Map()

  function render(now) {
    frame = 0
    if (walk) {
      if (keys.size) {
        const dt = Math.min(0.06, (now - lastTime) * 0.001)
        const held = (code) => Number(keys.has(code))
        pose.yaw += dt * 1.94 * (held('ArrowRight') - held('ArrowLeft'))
        const forward =
          Number(keys.has('KeyW') || keys.has('ArrowUp')) -
          Number(keys.has('KeyS') || keys.has('ArrowDown'))
        const right = held('KeyD') - held('KeyA')
        const step = (dt * 2) / Math.max(1, Math.hypot(forward, right))
        const dx = step * (Math.sin(pose.yaw) * forward + Math.cos(pose.yaw) * right)
        const dy = step * (-Math.cos(pose.yaw) * forward + Math.sin(pose.yaw) * right)
        if (navigable({ x: pose.x + dx, y: pose.y }, rooms, walls)) pose.x += dx
        if (navigable({ x: pose.x, y: pose.y + dy }, rooms, walls)) pose.y += dy
        active = rooms.find((room) => inside(pose, room)) || active
        invalidate()
      }
      eye.position.set(pose.x, Math.min(1.58, active.height * 0.86), pose.y)
      eye.rotation.set(pitch, -pose.yaw, 0, 'YXZ')
      report(active.id, pose)
    }
    lastTime = now
    renderer.render(world.scene, walk ? eye : top)
  }
  function invalidate() {
    if (!frame) frame = requestAnimationFrame(render)
  }
  function reset() {
    top.position.set(cx + distance * 0.81, distance * 1.91, cy + distance * 1.58)
    top.zoom = 1
    controls.target.set(cx, 0.52, cy)
    top.updateProjectionMatrix()
    controls.update()
    invalidate()
  }
  function size() {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height || (lastWidth === width && lastHeight === height)) return
    lastWidth = width
    lastHeight = height
    const aspect = width / height
    // Reserve room for the tool strip in short, landscape windows.
    const usable = clamp(height - 128, height * 0.49, height / 1.18)
    const halfWidth = (w * 0.89 + d * 0.46 + 0.5) * 0.59
    const halfHeight = ((d * 0.89 + w * 0.46) * 0.74 + 1.64) * 0.5
    const scale = Math.max(halfWidth / aspect, (halfHeight * height) / usable)
    Object.assign(top, { left: -scale * aspect, right: scale * aspect, top: scale, bottom: -scale })
    top.updateProjectionMatrix()
    eye.aspect = aspect
    eye.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    invalidate()
  }
  function jump(id) {
    active = rooms.find((room) => room.id === id) || rooms[0]
    if (!entrances.has(active)) entrances.set(active, entrance(active))
    pose = { ...entrances.get(active) }
    pitch = -0.16
    invalidate()
  }
  function setView(firstPerson, full, id) {
    if (walk === firstPerson && fullHeight === full && lastWidth) return
    if (firstPerson && !walk) jump(id)
    keys.clear()
    walk = firstPerson
    fullHeight = full
    controls.enabled = !walk
    world.show(walk, fullHeight)
    renderer.shadowMap.needsUpdate = true
    invalidate()
  }
  function zoom(amount) {
    top.zoom = clamp(top.zoom * amount, controls.minZoom, controls.maxZoom)
    top.updateProjectionMatrix()
    invalidate()
  }
  function press(key) {
    if (!keys.size) lastTime = performance.now()
    keys.add(key)
    invalidate()
  }
  function release(key) {
    keys.delete(key)
  }
  function keydown(event) {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    if (
      event.defaultPrevented ||
      event.target.isContentEditable ||
      event.target.closest('input, select, textarea, dialog')
    )
      return
    if (event.target !== document.body && !canvas.parentElement.contains(event.target)) return
    if (!walk) {
      if (event.target !== canvas) return
      const step = Math.PI / 14
      switch (event.code) {
        case 'ArrowRight':
          controls.rotateLeft(step)
          break
        case 'ArrowLeft':
          controls.rotateLeft(-step)
          break
        case 'ArrowDown':
          controls.rotateUp(-step)
          break
        case 'ArrowUp':
          controls.rotateUp(step)
          break
        case 'Home':
          reset()
          break
        case 'Equal':
        case 'NumpadAdd':
          zoom(1.22)
          break
        case 'Minus':
        case 'NumpadSubtract':
          zoom(1 / 1.22)
          break
        default:
          return
      }
      event.preventDefault()
      return
    }
    if (!movement.includes(event.code)) return
    event.preventDefault()
    press(event.code)
  }
  function keyup(event) {
    release(event.code)
  }
  let drag = null
  function pointerdown(e) {
    if (!walk || drag || e.button !== 0) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, pitch, yaw: pose.yaw }
    canvas.setPointerCapture(e.pointerId)
  }
  function pointermove(e) {
    if (drag?.id !== e.pointerId || !walk) return
    pose.yaw = drag.yaw - (e.clientX - drag.x) * 0.005
    pitch = clamp(drag.pitch + (e.clientY - drag.y) * 0.005, -1.42, 1.42)
    invalidate()
  }
  function pointerup(e) {
    if (drag?.id === e.pointerId) drag = null
  }
  function stop() {
    drag = null
    keys.clear()
  }
  function roomAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    const ray = new T.Raycaster()
    ray.setFromCamera(
      {
        x: ((clientX - rect.left) * 2) / rect.width - 1,
        y: 1 - ((clientY - rect.top) * 2) / rect.height,
      },
      top,
    )
    const hit = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), 0), new T.Vector3())
    return hit && rooms.find((room) => inside({ x: hit.x, y: hit.z }, room))
  }
  function snapshot() {
    // Redraw just before capture so the GPU drawing buffer can stay transient.
    renderer.render(world.scene, walk ? eye : top)
    const image = document.createElement('canvas')
    image.width = canvas.width
    image.height = canvas.height
    const ctx = image.getContext('2d')
    ctx.fillStyle = walk ? '#d9e8ed' : '#f2f5ef'
    ctx.fillRect(0, 0, image.width, image.height)
    ctx.drawImage(canvas, 0, 0)
    return new Promise((resolve) => image.toBlob(resolve, 'image/png'))
  }
  const listeners = new AbortController()
  const on = (el, event, fn) => el.addEventListener(event, fn, { signal: listeners.signal })
  on(canvas, 'pointerdown', pointerdown)
  on(canvas, 'pointermove', pointermove)
  on(canvas, 'lostpointercapture', pointerup)
  on(window, 'keydown', keydown)
  on(window, 'keyup', keyup)
  on(window, 'blur', stop)
  on(document, 'visibilitychange', stop)
  on(document, 'focusin', (e) => {
    if (!canvas.parentElement.contains(e.target)) stop()
  })
  controls.addEventListener('change', invalidate)
  const observer = new ResizeObserver(size)
  observer.observe(canvas)
  setView(false, false)
  size()
  reset()
  return {
    zoom,
    reset,
    setView,
    jump,
    press,
    release,
    roomAt,
    snapshot,
    dispose() {
      observer.disconnect()
      listeners.abort()
      controls.removeEventListener('change', invalidate)
      controls.dispose()
      cancelAnimationFrame(frame)
      world.dispose()
      renderer.dispose()
    },
  }
}
