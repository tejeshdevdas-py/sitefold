import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { buildLevels, createSite } from './sceneWorld.js'
import { frameBuilding, bearing, elevation, placeLabels } from './building.js'
import { addExterior } from './exteriorGeometry.js'

function bitmap(w, h) {
  const image = document.createElement('canvas')
  image.width = w
  image.height = h
  const ctx = image.getContext('2d')
  ctx.fillStyle = '#f2f5ef'
  ctx.fillRect(0, 0, w, h)
  return ctx
}
const encode = (ctx) => new Promise((resolve) => ctx.canvas.toBlob(resolve, 'image/png'))
export async function svgSnapshot(svg) {
  const { width: w, height: h } = svg.viewBox.baseVal
  const scale = 2400 / Math.max(w, h)
  const ctx = bitmap(Math.ceil(w * scale), Math.ceil(h * scale))
  const node = svg.cloneNode(true)
  node.setAttribute('width', ctx.canvas.width)
  node.setAttribute('height', ctx.canvas.height)
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(node)], { type: 'image/svg+xml' }),
  )
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    ctx.drawImage(img, 0, 0)
    return encode(ctx)
  } finally {
    URL.revokeObjectURL(url)
  }
}

function guides(extent) {
  const { x, y, w, d } = extent
  const points = []
  for (const a of [x, x + w])
    for (const b of [y, y + d]) {
      points.push(new T.Vector3(a, 0, b), new T.Vector3(a, 1, b))
    }
  const axes = new T.LineSegments(
    new T.BufferGeometry().setFromPoints(points),
    new T.LineDashedMaterial({
      color: '#668d83',
      transparent: true,
      opacity: 0.65,
      dashSize: 0.14,
      gapSize: 0.14,
    }),
  )
  axes.computeLineDistances()
  return axes
}

export function mountBuilding(canvas, model, labels, exterior, review = false) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true })
  if (!context) return
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.type = T.PCFShadowMap
  const top = model.levels.at(-1)
  const limit =
    top.elevation +
    top.height +
    top.index * Math.max(8, model.gap * 2) +
    (exterior?.version === 2
      ? Math.max(6, model.extent.w, model.extent.d)
      : exterior
        ? exterior.roof.rise + 2 * exterior.roof.overhang + 0.3
        : 0)
  const distance = Math.hypot(model.extent.w, model.extent.d, limit) + 6
  const site = createSite(model.extent, limit)
  const selected = new T.MeshStandardMaterial({ color: '#028572' })
  const axes = guides(model.extent)
  site.scene.add(axes)
  const storeys = new Map()
  const layers = buildLevels(model, site)
  const finish = addExterior(model, layers, exterior, { onReady: () => tick() })
  if (review && finish?.deck) {
    finish.deck.traverse((node) => {
      if (node.isMesh) {
        node.material.transparent = true
        node.material.opacity = 0.8
      }
    })
    const wire = new T.LineBasicMaterial({
      color: '#00ffd0',
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    })
    for (const [i, { floor }] of model.levels.entries()) {
      const points = []
      for (const r of floor.rooms) {
        r.points.forEach((p, j) => {
          const b = r.points[(j + 1) % r.points.length]
          for (const y of [0, r.height]) points.push(p.x, y, p.y, b.x, y, b.y)
          points.push(p.x, 0, p.y, p.x, r.height, p.y)
        })
      }
      const geo = new T.BufferGeometry()
      geo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
      const lines = new T.LineSegments(geo, wire)
      lines.name = 'Measured plan'
      lines.renderOrder = 10
      layers[i].add(lines)
    }
  }
  finish?.deck?.updateWorldMatrix(true, false)
  const cap = finish?.deck ? new T.Box3().setFromObject(finish.deck, true) : null
  for (const [i, layer] of layers.entries()) {
    const { floor } = model.levels[i]
    layer.userData.floorId = floor.id
    layer.traverse((node) => {
      if (node.castShadow) node.userData.shadowCaster = true
    })
    site.scene.add(layer)
    storeys.set(floor.id, layer)
  }
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, distance * 5)
  const controls = new OrbitControls(camera, canvas)
  controls.maxPolarAngle = Math.PI * 0.497
  controls.minPolarAngle = 0.02
  controls.rotateSpeed = 0.75
  controls.minZoom = 0.35
  controls.maxZoom = 16
  const focus = new T.Vector3()
  let current,
    active,
    isolated,
    frame,
    raf = 0,
    pointer
  let width = 0,
    height = 0
  const tick = () => {
    if (!raf) raf = requestAnimationFrame(draw)
  }
  function resize() {
    if (!current) return
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    if (width !== w || height !== h) {
      width = w
      height = h
      renderer.setSize(w, h, false)
    }
    frame = frameBuilding(current, w, h)
    if (review) {
      const radius = Math.hypot(current.extent.w, current.extent.d)
      frame.scale = Math.min(w / (radius + 1), h / (0.6 * radius + current.height + 1))
      frame.dx = frame.dy = 0
    }
    const { scale, dx, dy } = frame
    Object.assign(camera, {
      left: (-w / 2 - dx) / scale,
      right: (w / 2 - dx) / scale,
      top: (h / 2 + dy) / scale,
      bottom: (-h / 2 + dy) / scale,
    })
    camera.updateProjectionMatrix()
    tick()
  }
  function reset() {
    controls.target.copy(focus)
    camera.position
      .copy(focus)
      .add(new T.Vector3().setFromSphericalCoords(distance * 2, Math.PI / 2 - elevation, bearing))
    camera.zoom = 1
    camera.updateProjectionMatrix()
    controls.update()
    tick()
  }
  function zoom(amount) {
    camera.zoom = T.MathUtils.clamp(camera.zoom * amount, controls.minZoom, controls.maxZoom)
    camera.updateProjectionMatrix()
    tick()
  }
  function show(next, id, full, solo, roof = false, showExterior = true) {
    const refit = !current || solo !== isolated || (solo && id !== active)
    current = next
    active = id
    isolated = solo
    const last = current.levels.at(-1)
    axes.visible = last.base > last.elevation
    const showRoof = roof && full && !solo && !axes.visible
    finish?.show(full && showExterior, showRoof, full && !solo && !axes.visible)
    if (showRoof && cap && !cap.isEmpty()) {
      const e = next.extent
      const x = Math.min(e.x, cap.min.x),
        y = Math.min(e.y, cap.min.z)
      const w = Math.max(e.x + e.w, cap.max.x) - x,
        d = Math.max(e.y + e.d, cap.max.z) - y
      current = {
        ...next,
        height: Math.max(next.height, cap.max.y),
        extent: { x, y, w, d, cx: x + w / 2, cy: y + d / 2 },
      }
    }
    const center = new T.Vector3(current.extent.cx, current.height / 2, current.extent.cy)
    const delta = center.clone().sub(focus)
    focus.copy(center)
    controls.target.add(delta)
    camera.position.add(delta)
    storeys.forEach((layer) => {
      layer.visible = false
    })
    for (const { floor, base } of current.levels) {
      const layer = storeys.get(floor.id)
      layer.visible = true
      layer.position.y = base
      layer.getObjectByName('cutaway').visible = !full
      layer.getObjectByName('full').visible = full
      layer.getObjectByName('slab').material =
        floor.id === active && !(finish && full && showExterior) ? selected : site.slab
      const cover = layer.getObjectByName('roof')
      if (cover) cover.visible = showRoof
    }
    axes.scale.y = axes.material.scale = last.base
    // Expanded levels are a diagram. A displaced upper floor should not
    // cast a building-sized shadow across the ground or the floor below.
    site.ground.visible = !axes.visible
    for (const { floor, index } of current.levels) {
      const casts = !axes.visible || index === current.levels[0].index
      storeys.get(floor.id).traverse((node) => {
        if (node.userData.shadowCaster) node.castShadow = casts
      })
    }
    renderer.shadowMap.needsUpdate = true
    resize()
    if (refit) reset()
    else controls.update()
    tick()
  }
  function draw() {
    raf = 0
    if (!frame) return
    renderer.render(site.scene, camera)
    // Pin each label to the leftmost projected point, even when orbiting.
    const v = new T.Vector3()
    const anchors = current.levels.map(({ model, base, floor }) => {
      let x = Infinity,
        y = 0
      for (const p of model.points) {
        v.set(p.x, base + 0.04, p.y).project(camera)
        if (v.x < x) {
          x = v.x
          y = v.y
        }
      }
      return { id: floor.id, x: ((x + 1) * width) / 2, y: ((1 - y) * height) / 2 }
    })
    const visible = placeLabels(anchors, active, frame, height)
    const start = frame.compact ? 39 : Math.min(177, width * 0.2 - 8)
    for (const [id, label] of labels) {
      const anchor = visible.find((p) => p.id === id)
      label.style.visibility = anchor ? 'visible' : 'hidden'
      if (!anchor) continue
      label.style.top = anchor.center + 'px'
      const dx = Math.max(0, anchor.x - start - 3),
        dy = anchor.y - anchor.center
      const line = label.lastElementChild
      line.style.width = (dx > 0 ? Math.hypot(dx, dy) : 0) + 'px'
      line.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)'
    }
    return { visible, start }
  }
  function snapshot() {
    cancelAnimationFrame(raf)
    const { visible, start } = draw()
    const ctx = bitmap(canvas.width, canvas.height)
    ctx.drawImage(canvas, 0, 0)
    ctx.scale(canvas.width / width, canvas.height / height)
    ctx.textBaseline = 'middle'
    for (const a of visible) {
      const label = labels.get(a.id)
      const color = active === a.id ? '#087c68' : '#344643'
      const lines = label.querySelector('small').textContent
      ctx.strokeStyle = color
      if (a.x > start) {
        ctx.beginPath()
        ctx.moveTo(start, a.center)
        ctx.lineTo(a.x, a.y)
        ctx.stroke()
      }
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(7, a.center - 14, 28, 28, 7)
      ctx.fill()
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 12px Arial'
      ctx.fillText(label.firstElementChild.textContent, 14, a.center)
      if (!frame.compact) {
        ctx.fillStyle = color
        ctx.font = 'bold 13px Arial'
        ctx.fillText(label.querySelector('span').firstChild.textContent, 42, a.center - 7, start - 46)
        ctx.font = '11px Arial'
        ctx.fillText(lines, 42, a.center + 8, start - 46)
      }
    }
    return encode(ctx)
  }
  function pick(x, y) {
    if (!pointer || Math.hypot(x - pointer.x, y - pointer.y) > 5) return
    const rect = canvas.getBoundingClientRect()
    const ray = new T.Raycaster()
    ray.setFromCamera(
      { x: ((x - rect.left) * 2) / rect.width - 1, y: 1 - ((y - rect.top) * 2) / rect.height },
      camera,
    )
    const candidates = []
    storeys.forEach((layer) =>
      layer.traverseVisible((node) => {
        if (node.isMesh) candidates.push(node)
      }),
    )
    let node = ray.intersectObjects(candidates, false)[0]?.object
    while (node && !node.userData.floorId) node = node.parent
    return node?.userData.floorId
  }
  const listeners = new AbortController()
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      pointer = { x: e.clientX, y: e.clientY }
    },
    { signal: listeners.signal },
  )
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const amount = Math.PI / 14
      switch (e.code) {
        case 'ArrowRight':
          controls.rotateLeft(amount)
          break
        case 'ArrowLeft':
          controls.rotateLeft(-amount)
          break
        case 'ArrowUp':
          controls.rotateUp(amount)
          break
        case 'ArrowDown':
          controls.rotateUp(-amount)
          break
        case 'Equal':
        case 'NumpadAdd':
          zoom(1.22)
          break
        case 'Minus':
        case 'NumpadSubtract':
          zoom(1 / 1.22)
          break
        case 'Home':
          reset()
          break
        default:
          return
      }
      e.preventDefault()
    },
    { signal: listeners.signal },
  )
  controls.addEventListener('change', tick)
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  return {
    show,
    review(matrix, outline) {
      if (!review || !finish?.deck) return
      const root = finish.deck
      root.matrix.set(...matrix)
      root.matrix.elements[13] -= model.levels[0].elevation
      root.matrixWorldNeedsUpdate = true
      root.traverse((node) => {
        if (node.isMesh) node.material.opacity = outline ? 0.8 : 1
      })
      for (const layer of layers) layer.getObjectByName('Measured plan').visible = outline
      renderer.shadowMap.needsUpdate = true
      tick()
    },
    reset,
    zoom,
    pick,
    snapshot,
    dispose() {
      observer.disconnect()
      listeners.abort()
      controls.removeEventListener('change', tick)
      controls.dispose()
      cancelAnimationFrame(raf)
      finish?.dispose()
      site.dispose()
      selected.dispose()
      renderer.dispose()
    },
  }
}
