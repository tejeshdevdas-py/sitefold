import { MathUtils, PerspectiveCamera, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createDepthOrder, SPLAT_STRIDE } from './twinData.js'

const gaussianVertex = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D gaussianData;
uniform highp sampler2D harmonics;
uniform bool directional;
uniform vec3 cameraPosition;
uniform mat4 viewMatrix, projectionMatrix;
uniform vec2 viewport;
uniform float nearPlane;
layout(location = 0) in uint gaussianId;
out vec2 uv;
flat out vec4 color;

vec3 rotate(vec4 q, vec3 point) {
  return point + 2.0 * cross(q.xyz, cross(q.xyz, point) + q.w * point);
}

void main() {
  int id = int(gaussianId);
  ivec2 address = ivec2((id % 512) * 3, id / 512);
  vec4 position = texelFetch(gaussianData, address, 0);
  vec4 size = texelFetch(gaussianData, address + ivec2(1, 0), 0);
  vec4 rotation = texelFetch(gaussianData, address + ivec2(2, 0), 0);
  vec4 eye = viewMatrix * vec4(position.xyz, 1.0);
  vec4 center = projectionMatrix * eye;
  if (-eye.z <= nearPlane) {
    gl_Position = vec4(2.0, 0.0, 0.0, 1.0);
    return;
  }

  // Project the three scaled covariance axes through the local perspective Jacobian.
  vec4 q = vec4(rotation.xyz, size.w);
  mat3 basis = mat3(viewMatrix) * mat3(
    rotate(q, vec3(size.x, 0.0, 0.0)),
    rotate(q, vec3(0.0, size.y, 0.0)),
    rotate(q, vec3(0.0, 0.0, size.z))
  );
  float invDepth = -1.0 / eye.z;
  vec2 focal = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * viewport * 0.5;
  vec3 rowX = vec3(basis[0].x, basis[1].x, basis[2].x);
  vec3 rowY = vec3(basis[0].y, basis[1].y, basis[2].y);
  vec3 rowZ = vec3(basis[0].z, basis[1].z, basis[2].z);
  vec3 projectedX = (rowX + eye.x * invDepth * rowZ) * focal.x * invDepth;
  vec3 projectedY = (rowY + eye.y * invDepth * rowZ) * focal.y * invDepth;
  projectedX = clamp(projectedX, vec3(-1e8), vec3(1e8));
  projectedY = clamp(projectedY, vec3(-1e8), vec3(1e8));
  float a = dot(projectedX, projectedX);
  float b = dot(projectedX, projectedY);
  float c = dot(projectedY, projectedY);
  float halfTrace = (a + c) * 0.5;
  vec2 delta = vec2((a - c) * 0.5, b);
  float split = length(delta);
  float angle = split > 1e-8 ? 0.5 * atan(2.0 * b, a - c) : 0.0;
  vec2 major = vec2(cos(angle), sin(angle));
  // The squared cross product gives the determinant without subtracting nearly equal terms.
  vec3 crossRows = cross(projectedX, projectedY);
  float majorVariance = halfTrace + split;
  float minorVariance = dot(crossRows, crossRows) / max(majorVariance, 1e-8);
  vec2 sigma = min(vec2(150.0), sqrt(vec2(majorVariance, minorVariance) + 0.21));
  uv = 3.0 * vec2((gl_VertexID & 1) == 1 ? 1.0 : -1.0, gl_VertexID >= 2 ? 1.0 : -1.0);
  vec2 shift = major * uv.x * sigma.x + vec2(-major.y, major.x) * uv.y * sigma.y;
  gl_Position = center + vec4(2.0 * shift / viewport * center.w, 0.0, 0.0);

  uint rgb = uint(rotation.w);
  color = vec4(vec3(float(rgb >> 16), float((rgb >> 8) & 255u), float(rgb & 255u)) / 255.0, position.w);
  if(directional) {
    vec3 d=normalize(position.xyz-cameraPosition);
    for(int i=0;i<3;i++) {
      vec3 sh=texelFetch(harmonics,address+ivec2(i,0),0).xyz;
      color[i]=clamp(color[i]+dot(sh,d),0.0,1.0);
    }
  }
}
`
const gaussianFragment = `#version 300 es
precision highp float;
in vec2 uv;
flat in vec4 color;
out vec4 fragment;
void main() {
  float radius = dot(uv, uv);
  if (radius > 9.0) discard;
  float alpha = min(0.995, color.a * exp(-0.5 * radius));
  if (alpha < 0.0039) discard;
  fragment = vec4(color.rgb * alpha, alpha);
}
`

const lineVertex = `#version 300 es
layout(location = 0) in vec3 position;
uniform mat4 viewMatrix, projectionMatrix;
void main() { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }
`
const lineFragment = `#version 300 es
precision mediump float;
out vec4 fragment;
void main() { fragment = vec4(0.32, 0.86, 0.73, 1.0) * 0.85; }
`

function program(gl, vertex, fragment) {
  const result = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const problem = gl.getShaderInfoLog(shader)
      gl.deleteShader(shader)
      gl.deleteProgram(result)
      throw Error(problem || 'Cannot compile the Gaussian renderer.')
    }
    gl.attachShader(result, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(result)
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) {
    const problem = gl.getProgramInfoLog(result)
    gl.deleteProgram(result)
    throw Error(problem || 'Cannot initialize the Gaussian renderer.')
  }
  return result
}

export function mountTwin(canvas, cloud, fail) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
  if (!gl) throw Error('This viewer needs WebGL 2.')
  const gaussian = program(gl, gaussianVertex, gaussianFragment)
  const lines = program(gl, lineVertex, lineFragment)
  const texture = gl.createTexture()
  const harmonics = cloud.sh ? gl.createTexture() : null
  const orderBuffer = gl.createBuffer(),
    lineBuffer = gl.createBuffer()
  const instances = gl.createVertexArray(),
    overlay = gl.createVertexArray()
  const count = cloud.data.length / SPLAT_STRIDE
  const depthOrder = createDepthOrder(cloud.data)
  const matrices = (p) => ({
    view: gl.getUniformLocation(p, 'viewMatrix'),
    projection: gl.getUniformLocation(p, 'projectionMatrix'),
  })
  const viewUniforms = matrices(gaussian),
    lineUniforms = matrices(lines)
  const nearUniform = gl.getUniformLocation(gaussian, 'nearPlane')
  const viewportUniform = gl.getUniformLocation(gaussian, 'viewport')
  const sortPose = new Float64Array(4).fill(NaN)
  let visible = 0
  gl.bindVertexArray(instances)
  gl.bindBuffer(gl.ARRAY_BUFFER, orderBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, count * 4, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribIPointer(0, 1, gl.UNSIGNED_INT, 0, 0)
  gl.vertexAttribDivisor(0, 1)
  gl.bindVertexArray(overlay)
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 1536, Math.ceil(count / 512))
  const rows = Math.floor(count / 512)
  const remainder = count % 512
  const offset = rows * 512 * SPLAT_STRIDE
  if (rows)
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      1536,
      rows,
      gl.RGBA,
      gl.FLOAT,
      cloud.data.subarray(0, offset),
    )
  if (remainder)
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      rows,
      remainder * 3,
      1,
      gl.RGBA,
      gl.FLOAT,
      cloud.data.subarray(offset),
    )
  if (harmonics) {
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, harmonics)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    const height = Math.ceil(count / 512)
    const values = new Float32Array(height * 1536 * 4)
    for (let i = 0; i < cloud.sh.length; i++) values[i + Math.floor(i / 3)] = cloud.sh[i]
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1536, height, 0, gl.RGBA, gl.FLOAT, values)
    gl.activeTexture(gl.TEXTURE0)
  }
  if (gl.getError() !== gl.NO_ERROR) {
    releaseGraphics()
    throw Error('The device could not allocate this Gaussian view.')
  }
  gl.useProgram(gaussian)
  gl.uniform1i(gl.getUniformLocation(gaussian, 'gaussianData'), 0)
  gl.uniform1i(gl.getUniformLocation(gaussian, 'harmonics'), harmonics ? 1 : 0)
  gl.uniform1i(gl.getUniformLocation(gaussian, 'directional'), harmonics ? 1 : 0)
  const eyeUniform = gl.getUniformLocation(gaussian, 'cameraPosition')
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.clearColor(0.055, 0.083, 0.086, 1)

  const center = new Vector3(...cloud.bounds.center)
  const radius = cloud.bounds.radius
  const camera = new PerspectiveCamera(49, 1, Math.max(radius / 30_000, 0.0002), radius * 160)
  let orbit = makeOrbit()
  const listeners = new AbortController()
  const keys = new Set()
  const movement = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ])
  const north = new Vector3(0, 0, -1),
    right = new Vector3(),
    forward = new Vector3()
  const look = new Vector3(),
    target = new Vector3()
  let mode = 'orbit',
    yaw = 0,
    pitch = 0,
    linesCount = 0,
    pointer
  let frame = 0,
    previousTime = 0,
    disposed = false

  function makeOrbit() {
    const controls = new OrbitControls(camera, canvas)
    controls.minPolarAngle = 0.025
    controls.maxPolarAngle = Math.PI - 0.025
    controls.minDistance = Math.max(camera.near * 6, radius * 0.01)
    controls.maxDistance = radius * 25
    controls.addEventListener('change', invalidate)
    return controls
  }

  function invalidate() {
    if (!frame && !disposed) frame = requestAnimationFrame(render)
  }

  function basis() {
    forward.copy(north).applyAxisAngle(camera.up, yaw)
    right.crossVectors(forward, camera.up).normalize()
  }

  function orient() {
    basis()
    look.copy(forward).multiplyScalar(Math.cos(pitch)).addScaledVector(camera.up, Math.sin(pitch))
    camera.lookAt(target.copy(camera.position).addScaledVector(look, radius))
  }

  function move(x, y, dt = 0.3) {
    basis()
    const step = (Math.max(radius * 0.22, 0.06) * dt) / Math.max(1, Math.hypot(x, y))
    camera.position.addScaledVector(right, x * step).addScaledVector(forward, y * step)
    orient()
    invalidate()
  }

  function render(now) {
    frame = 0
    if (mode === 'walk' && keys.size) {
      const dt = Math.min(0.06, Math.max(0, (now - previousTime) * 0.001))
      const held = (code) => Number(keys.has(code))
      yaw += (held('ArrowLeft') - held('ArrowRight')) * dt * 1.75
      move(
        held('KeyD') - held('KeyA'),
        Number(keys.has('KeyW') || keys.has('ArrowUp')) -
          Number(keys.has('KeyS') || keys.has('ArrowDown')),
        dt,
      )
    }
    previousTime = now
    camera.updateMatrixWorld()
    const view = camera.matrixWorldInverse.elements
    // A lateral translation alone does not affect camera-space depth.
    if ([2, 6, 10, 14].some((j, i) => view[j] !== sortPose[i])) {
      const order = depthOrder(view, camera.near, camera.far)
      visible = order.length
      if (visible) {
        gl.bindBuffer(gl.ARRAY_BUFFER, orderBuffer)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, order)
      }
      ;[2, 6, 10, 14].forEach((j, i) => {
        sortPose[i] = view[j]
      })
    }
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(gaussian)
    gl.uniformMatrix4fv(viewUniforms.view, false, view)
    gl.uniformMatrix4fv(viewUniforms.projection, false, camera.projectionMatrix.elements)
    gl.uniform2f(viewportUniform, canvas.width, canvas.height)
    gl.uniform1f(nearUniform, camera.near)
    gl.uniform3f(eyeUniform, camera.position.x, camera.position.y, camera.position.z)
    gl.bindVertexArray(instances)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, visible)
    if (linesCount) {
      gl.useProgram(lines)
      gl.uniformMatrix4fv(lineUniforms.view, false, view)
      gl.uniformMatrix4fv(lineUniforms.projection, false, camera.projectionMatrix.elements)
      gl.bindVertexArray(overlay)
      gl.drawArrays(gl.LINES, 0, linesCount)
    }
  }

  function reset() {
    mode = 'orbit'
    orbit.enabled = true
    yaw = 0
    pitch = 0
    keys.clear()
    const fittedHalfFov = Math.atan(
      Math.tan(MathUtils.degToRad(camera.fov / 2)) * Math.min(1, camera.aspect),
    )
    const distance = Math.min(orbit.maxDistance, (radius * 1.12) / Math.sin(fittedHalfFov))
    basis()
    camera.position
      .copy(center)
      .addScaledVector(forward, -0.74 * distance)
      .addScaledVector(right, 0.52 * distance)
      .addScaledVector(camera.up, 0.42 * distance)
    orbit.target.copy(center)
    orbit.update()
    invalidate()
  }

  let fitted = false
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5, 1920 / Math.max(w, h))
    canvas.width = Math.max(1, Math.floor(w * ratio))
    canvas.height = Math.max(1, Math.floor(h * ratio))
    gl.viewport(0, 0, canvas.width, canvas.height)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    if (!fitted) {
      fitted = true
      reset()
    }
    invalidate()
  }

  function walk(start) {
    mode = 'walk'
    orbit.enabled = false
    keys.clear()
    if (start) {
      camera.position.fromArray(start.position)
      yaw = start.yaw
      pitch = -0.06
    } else {
      camera.getWorldDirection(look)
      forward.copy(look).addScaledVector(camera.up, -look.dot(camera.up)).normalize()
      yaw = Math.atan2(camera.up.dot(right.crossVectors(north, forward)), north.dot(forward))
      pitch = Math.asin(MathUtils.clamp(look.dot(camera.up), -0.99, 0.99))
    }
    orient()
    invalidate()
  }

  const signal = listeners.signal
  const on = (name, fn, options = {}) => canvas.addEventListener(name, fn, { signal, ...options })
  on('pointerdown', (event) => {
    canvas.focus({ preventScroll: true })
    if (mode !== 'walk' || pointer || event.button !== 0) return
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
    canvas.setPointerCapture(event.pointerId)
  })
  on('pointermove', (event) => {
    if (mode !== 'walk' || pointer?.id !== event.pointerId) return
    yaw -= (event.clientX - pointer.x) * 0.004
    pitch = MathUtils.clamp(pitch - (event.clientY - pointer.y) * 0.004, -1.44, 1.44)
    pointer.x = event.clientX
    pointer.y = event.clientY
    orient()
    invalidate()
  })
  on('lostpointercapture', (event) => {
    if (pointer?.id === event.pointerId) pointer = undefined
  })
  on(
    'wheel',
    (event) => {
      if (mode !== 'walk') return
      event.preventDefault()
      move(0, -Math.sign(event.deltaY))
    },
    { passive: false },
  )
  on('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    if (mode === 'walk' && movement.has(event.code)) {
      keys.add(event.code)
      invalidate()
    } else if (mode === 'orbit') {
      if (event.code === 'ArrowLeft') orbit.rotateLeft(-0.2)
      else if (event.code === 'ArrowRight') orbit.rotateLeft(0.2)
      else if (event.code === 'ArrowUp') orbit.rotateUp(0.14)
      else if (event.code === 'ArrowDown') orbit.rotateUp(-0.14)
      else if (event.code === 'Equal') zoom(1.2)
      else if (event.code === 'Minus') zoom(1 / 1.2)
      else return
      invalidate()
    } else return
    event.preventDefault()
  })
  on('keyup', (event) => keys.delete(event.code))
  on('blur', () => keys.clear())
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  function zoom(amount) {
    if (mode === 'walk') {
      move(0, Math.sign(amount - 1))
      return
    }
    look.copy(camera.position).sub(orbit.target)
    look.setLength(MathUtils.clamp(look.length() / amount, orbit.minDistance, orbit.maxDistance))
    camera.position.copy(orbit.target).add(look)
    orbit.update()
    invalidate()
  }

  function releaseGraphics() {
    gl.deleteVertexArray(instances)
    gl.deleteVertexArray(overlay)
    gl.deleteBuffer(orderBuffer)
    gl.deleteBuffer(lineBuffer)
    gl.deleteTexture(texture)
    if (harmonics) gl.deleteTexture(harmonics)
    gl.deleteProgram(gaussian)
    gl.deleteProgram(lines)
  }

  function dispose() {
    disposed = true
    keys.clear()
    listeners.abort()
    observer.disconnect()
    orbit.removeEventListener('change', invalidate)
    orbit.dispose()
    cancelAnimationFrame(frame)
    releaseGraphics()
  }

  on('webglcontextlost', (event) => {
    event.preventDefault()
    dispose()
    fail('The graphics context was lost. Reopen the twin to try again.')
  })

  return {
    reset,
    walk,
    zoom,
    move,
    up(axis) {
      orbit.removeEventListener('change', invalidate)
      orbit.dispose()
      camera.up.set(0, 0, 0)
      camera.up[axis.slice(-1).toLowerCase()] = axis.startsWith('-') ? -1 : 1
      north.set(0, 0, camera.up.z === 0 ? -1 : 0)
      if (camera.up.z) north.y = -1
      orbit = makeOrbit()
      yaw = 0
      reset()
    },
    setLines(data) {
      linesCount = data.length / 3
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      invalidate()
    },
    dispose,
  }
}
