import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  BetweenHorizontalStart,
  Blend,
  DoorOpen,
  RotateCcw,
  Upload,
} from 'lucide-react'
import {
  Box3,
  BufferGeometry,
  DirectionalLight,
  GridHelper,
  HemisphereLight,
  Line,
  LineBasicMaterial,
  LineLoop,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { bounds, edges, factor, lengthText } from './geometry.js'
import { buildForm, disposeForm, exportFormGLB } from './formGeometry.js'
import {
  applyArcWall,
  FORM_NAMES,
  formDefaults,
  packFormSettings,
  stairSite,
  unpackFormSettings,
} from './formPlan.js'
import { download } from './storage.js'
import './formStudio.css'

const modes = { arc: Blend, arch: DoorOpen, vault: BetweenHorizontalStart, spiral: RotateCcw }

const fields = {
  arc: [
    ['rise', 'Bow depth', 'length'],
    ['thickness', 'Wall thickness', 'length'],
    ['direction', 'Bow direction', { outward: 'Outward', inward: 'Inward' }],
  ],
  arch: [
    ['width', 'Opening width', 'length'],
    ['position', 'Center along wall', '%'],
    ['sill', 'Sill height', 'length'],
    ['jamb', 'Jamb height above sill', 'length'],
    ['rise', 'Arch rise', 'length'],
    ['thickness', 'Wall thickness', 'length'],
  ],
  vault: [
    ['rise', 'Vault rise', 'length'],
    ['thickness', 'Shell thickness', 'length'],
  ],
  spiral: [
    ['diameter', 'Stair diameter', 'length'],
    ['height', 'Total rise', 'length'],
    ['steps', 'Steps', ''],
    ['sweep', 'Total turn', '°'],
    ['start', 'Starting angle', '°'],
    ['direction', 'Direction', { clockwise: 'Clockwise', counterclockwise: 'Counterclockwise' }],
  ],
}

function Parameter({ field: [key, label, type], value, units, change }) {
  const scale = type === 'length' ? factor(units) : 1
  const unit = type === 'length' ? units : type
  const format = (n) => (Number.isFinite(n) ? String(Number((n * scale).toFixed(4))) : '')
  const parse = (input) => (input.trim() ? Number(input.replace(',', '.')) / scale : NaN)
  const [text, setText] = useState(() => format(value))
  useEffect(() => {
    if (!Object.is(parse(text), value)) setText(format(value))
  }, [value, units])
  return (
    <label className="sf-formstudio-field">
      {label}
      {typeof type === 'object' ? (
        <select value={value} onChange={(event) => change(key, event.target.value)}>
          {Object.entries(type).map(([v, name]) => (
            <option value={v} key={v}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        <span>
          <input
            type="text"
            inputMode={key === 'steps' ? 'numeric' : 'decimal'}
            value={text}
            onChange={(event) => {
              const next = event.target.value
              setText(next)
              change(key, parse(next))
            }}
          />
          {unit && <span aria-hidden="true">{unit}</span>}
        </span>
      )}
    </label>
  )
}

function FormOrbit({ room, model, mode, edge }) {
  const host = useRef(null)
  const driver = useRef(null)
  const [fallback, setFallback] = useState(false)
  const box = useMemo(() => bounds(room.points), [room])

  useEffect(() => {
    const element = host.current
    let renderer
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      setFallback(true)
      return
    }
    const scene = new Scene()
    const camera = new PerspectiveCamera(38, 1, 0.02, 2500)
    const span = Math.max(box.w, box.d, room.height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    element.appendChild(renderer.domElement)
    renderer.domElement.setAttribute('aria-hidden', 'true')
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.maxPolarAngle = Math.PI * 0.92
    controls.minDistance = Math.max(0.08, span * 0.05)
    controls.maxDistance = span * 12
    const light = new DirectionalLight('#fff4df', 2.8)
    light.position.set(-4, 8, 6)
    const fill = new DirectionalLight('#bcd5ef', 1.2)
    fill.position.set(5, 3, -6)
    scene.add(new HemisphereLight('#d9ebff', '#886d56', 2.2), light, fill)
    const context = new LineLoop(
      new BufferGeometry().setFromPoints(room.points.map((p) => new Vector3(p.x, 0.006, p.y))),
      new LineBasicMaterial({ color: '#adc9c6' }),
    )
    const selection = new Line(new BufferGeometry(), new LineBasicMaterial({ color: '#efac75' }))
    const grid = new GridHelper(span * 1.8, 20, '#566e72', '#2c4449')
    grid.position.set(box.x + box.w / 2, -0.012, box.y + box.d / 2)
    scene.add(context, grid, selection)
    const render = () => renderer.render(scene, camera)
    const resize = () => {
      const width = Math.max(1, element.clientWidth)
      const height = Math.max(1, element.clientHeight)
      renderer.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      render()
    }
    let current = null
    let previous = null
    const reset = () => {
      const base = new Box3(new Vector3(box.x, 0, box.y), new Vector3(box.r, 0, box.b))
      if (current) base.expandByObject(current)
      const center = base.getCenter(new Vector3())
      const radius = base.getSize(new Vector3()).length() / 2
      const angle = (camera.fov * Math.PI) / 360
      const distance =
        (radius * 1.08) / Math.sin(Math.atan(Math.tan(angle) * Math.min(1, camera.aspect)))
      controls.target.copy(center)
      camera.position.copy(center).add(new Vector3(1, 0.72, 1.18).normalize().multiplyScalar(distance))
      controls.update()
      render()
    }
    driver.current = {
      draw(group, type, wall) {
        current?.removeFromParent()
        current = group
        if (group) scene.add(group)
        const line = edges(room.points)[wall]
        selection.geometry.dispose()
        selection.geometry = new BufferGeometry().setFromPoints(
          line ? line.map((p) => new Vector3(p.x, 0.02, p.y)) : [],
        )
        if (type !== previous) reset()
        previous = type
        render()
      },
      reset,
      move(azimuth, elevation, zoom = 1) {
        const offset = camera.position.clone().sub(controls.target)
        const length = offset.length()
        const theta = Math.atan2(offset.x, offset.z) + azimuth
        const phi = Math.min(2.85, Math.max(0.12, Math.acos(offset.y / length) + elevation))
        const distance = Math.min(controls.maxDistance, Math.max(controls.minDistance, length * zoom))
        offset.set(
          distance * Math.sin(phi) * Math.sin(theta),
          distance * Math.cos(phi),
          distance * Math.sin(phi) * Math.cos(theta),
        )
        camera.position.copy(controls.target).add(offset)
        controls.update()
        render()
      },
    }
    controls.addEventListener('change', render)
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => {
      driver.current = null
      observer.disconnect()
      controls.dispose()
      context.geometry.dispose()
      context.material.dispose()
      selection.geometry.dispose()
      selection.material.dispose()
      grid.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [room, box])

  useEffect(() => driver.current?.draw(model, mode, edge), [model, mode, edge])
  const keys = (event) => {
    const steps = {
      ArrowLeft: [-0.16, 0],
      ArrowRight: [0.16, 0],
      ArrowUp: [0, -0.12],
      ArrowDown: [0, 0.12],
      '+': [0, 0, 0.85],
      '-': [0, 0, 1.18],
    }
    const movement = steps[event.key]
    if (!movement) return
    event.preventDefault()
    driver.current?.move(...movement)
  }
  return (
    <div className="sf-formstudio-viewport">
      <div
        className="sf-formstudio-canvas"
        ref={host}
        tabIndex={0}
        role="region"
        aria-label="Interactive 3D form preview"
        onKeyDown={keys}
      />
      {fallback && (
        <p className="sf-formstudio-fallback">
          3D preview requires WebGL. Form downloads remain available.
        </p>
      )}
      {!fallback && (
        <>
          <span className="sf-formstudio-orbit">Drag to orbit · scroll or pinch to zoom</span>
          <button type="button" className="sf-formstudio-reset" onClick={() => driver.current?.reset()}>
            <RotateCcw size={14} /> Reset view
          </button>
        </>
      )}
    </div>
  )
}

function FormRoom({ project, floor, units, room, close, apply }) {
  const defaults = useMemo(() => formDefaults(room, floor), [room, floor])
  const site = useMemo(() => stairSite(room), [room])
  const [kind, select] = useState('arc')
  const [parameters, setParameters] = useState(defaults)
  const [fileError, setFileError] = useState('')
  const [busy, setBusy] = useState(false)
  const upload = useRef(null)
  const settings = parameters[kind]
  const walls = useMemo(() => edges(room.points), [room])
  const result = useMemo(() => {
    try {
      return buildForm(room, kind, settings, site)
    } catch (error) {
      return { error: error.message }
    }
  }, [room, kind, settings, site])
  useEffect(
    () => () => {
      if (result.group) disposeForm(result.group)
    },
    [result],
  )
  const edit = useMemo(() => {
    if (kind !== 'arc' || result.error) return null
    try {
      return applyArcWall(floor, room.id, settings)
    } catch (error) {
      return { error: error.message }
    }
  }, [floor, room, kind, settings, result])
  const fileStem = (project.name + ' - ' + room.name + ' - ' + FORM_NAMES[kind]).replace(
    /[<>:"/\\|?*]/g,
    '_',
  )
  const change = (key, value) => {
    setFileError('')
    setParameters((all) => ({ ...all, [kind]: { ...all[kind], [key]: value } }))
  }
  const exportModel = async () => {
    setBusy(true)
    setFileError('')
    try {
      download(await exportFormGLB(result.group), fileStem + '.glb')
    } catch (error) {
      setFileError(error.message)
    } finally {
      setBusy(false)
    }
  }
  const saveSettings = () =>
    download(
      new Blob([packFormSettings(kind, settings)], { type: 'application/json' }),
      fileStem + '.form.json',
    )
  const openSettings = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setFileError('')
    try {
      if (file.size > 32768) throw Error('Choose a Sitefold form settings file under 32 KB.')
      const loaded = unpackFormSettings(await file.text(), defaults)
      const check = buildForm(room, loaded.kind, loaded.settings, site)
      disposeForm(check.group)
      setParameters((all) => ({ ...all, [loaded.kind]: loaded.settings }))
      select(loaded.kind)
    } catch (error) {
      setFileError(error.message)
    }
  }

  return (
    <div className="sf-formstudio">
      <div className="sf-formstudio-summary">
        <strong>{room.name}</strong>
        <span>
          {floor.name} · {lengthText(room.height, units)} ceiling
        </span>
      </div>
      <div className="sf-formstudio-modes" role="group" aria-label="Form type">
        {Object.entries(modes).map(([key, Icon]) => (
          <button
            key={key}
            type="button"
            aria-pressed={kind === key}
            onClick={() => {
              setFileError('')
              select(key)
            }}
          >
            <Icon size={16} aria-hidden="true" />
            {FORM_NAMES[key]}
          </button>
        ))}
      </div>
      <div className="sf-formstudio-workspace">
        <div className="sf-formstudio-preview">
          <FormOrbit room={room} model={result.group} mode={kind} edge={settings.edge} />
          {result.metrics && (
            <dl className="sf-formstudio-metrics">
              {result.metrics.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{lengthText(value, units)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="sf-formstudio-controls">
          {kind !== 'spiral' && (
            <label className="sf-formstudio-field">
              {kind === 'vault' ? 'Ridge parallel to' : 'Wall'}
              <select
                value={settings.edge}
                onChange={(event) => change('edge', Number(event.target.value))}
              >
                {walls.map(([a, b], index) => (
                  <option key={index} value={index}>
                    Wall {index + 1} · {lengthText(Math.hypot(b.x - a.x, b.y - a.y), units)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="sf-formstudio-fields">
            {fields[kind].map((field) => (
              <Parameter
                key={kind + field[0]}
                field={field}
                value={settings[field[0]]}
                units={units}
                change={change}
              />
            ))}
          </div>
          {kind === 'spiral' && (
            <p className="sf-formstudio-note">
              Maximum diameter at the fitted center is {lengthText(site.diameter, units)}. Study
              geometry includes the center post and treads.
            </p>
          )}
          {result.error && (
            <p className="sf-formstudio-message" role="status">
              {result.error}
            </p>
          )}
          {edit?.error && (
            <p className="sf-formstudio-message" role="status">
              {edit.error} GLB export is available.
            </p>
          )}
          {edit?.floor && (
            <p className="sf-formstudio-note">
              Applying this curve replaces the straight wall with {edit.segments} editable segments
              within {lengthText(0.01, units)} of the arc.
            </p>
          )}
          {!result.error && kind !== 'arc' && (
            <p className="sf-formstudio-note">This study is available as a 3D model.</p>
          )}
        </div>
      </div>
      {fileError && (
        <p className="sf-formstudio-message" role="alert">
          {fileError}
        </p>
      )}
      <div className="sf-formstudio-actions">
        <input
          ref={upload}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={openSettings}
        />
        <button type="button" className="sf-secondary" onClick={() => upload.current.click()}>
          <Upload size={15} /> Load settings
        </button>
        <button type="button" className="sf-secondary" disabled={!result.group} onClick={saveSettings}>
          Save settings
        </button>
        <div className="sf-formstudio-main-actions">
          <button
            type="button"
            className={kind === 'arc' ? 'sf-secondary' : 'sf-primary'}
            disabled={!result.group || busy}
            onClick={exportModel}
          >
            <ArrowDownToLine size={15} /> {busy ? 'Exporting…' : 'Download GLB'}
          </button>
          {kind === 'arc' && (
            <button
              type="button"
              className="sf-primary"
              disabled={!edit?.floor || !apply}
              onClick={() => {
                apply(edit.floor)
                close()
              }}
            >
              Apply to plan
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function FormStudio(props) {
  if (!props.room) return <p>Select a room on this floor to start a form study.</p>
  return <FormRoom key={props.room.id} {...props} />
}
