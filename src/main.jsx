import { createRoot } from 'react-dom/client'
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createLiveSession } from './liveSession.js'
import {
  Box,
  DraftingCompass,
  Columns2,
  ListChecks,
  Search,
  House,
  Building2,
  ChevronDown,
  SquareDashed,
  Undo2,
  Redo2,
  Download,
  FileText,
  FolderOpen,
  Upload,
  Image,
  FileJson,
  ScanLine,
  Scan,
  ClipboardList,
  Layers,
  Calculator,
  Check,
  HardDrive,
  PanelLeft,
  X,
  CircleHelp,
  Printer,
  FolderPlus,
  FilePenLine,
  Pencil,
} from 'lucide-react'
import { uid, rect, areaText, area, validPoly, factor, move } from './geometry.js'
import { types, newProject, newFloor, room, readProject } from './model.js'
import { copyFloor, exampleProject, reorderFloor, restoreLayout, snapshot } from './renovation.js'
import { replace, roomError, attach } from './operations.js'
import { furnishRooms } from './layout.js'
import { projects, persist, download, fetchProject } from './storage.js'
import { captureLabel, nativeCapture } from './native.js'
import { Icon, Modal, Menu, Choice } from './ui.jsx'
import { Sidebar } from './Sidebar.jsx'
import { Notes, Report, Plate, exportGraphic, NoteEditor } from './Reports.jsx'
import Plan from './Plan.jsx'
const Scene = lazy(() => import('./Scene.jsx'))
const Compare = lazy(() => import('./Compare.jsx'))
const PlanReview = lazy(() => import('./PlanReview.jsx'))
const FieldStudio = lazy(() => import('./FieldStudio.jsx'))
const TwinStudio = lazy(() => import('./TwinStudio.jsx'))
const BuildingSheets = lazy(() => import('./BuildingSheets.jsx'))
const MeasurementCheck = lazy(() => import('./MeasurementCheck.jsx'))
const FormStudio = lazy(() => import('./FormStudio.jsx'))
const Lidar = lazy(() => import('./Lidar.jsx'))
const StairReview = lazy(() => import('./StairReview.jsx'))
const BuildingDownload = lazy(() => import('./BuildingDownload.jsx'))
const Exterior = lazy(() => import('./Exterior.jsx'))
const Photogrammetry = lazy(() => import('./Photogrammetry.jsx'))
import AlignFloor from './AlignFloor.jsx'
import Commands from './Commands.jsx'
import Estimate from './Estimate.jsx'
import Capture from './Capture.jsx'
import WallWalk from './WallWalk.jsx'
import './app.css'
import './studio.css'

const tabs = [
  ['plan', SquareDashed, 'Floor plan'],
  ['scene', Box, '3D view'],
  ['compare', Columns2, 'Compare'],
  ['notes', ClipboardList, 'Field notes'],
  ['estimate', Calculator, 'Estimate'],
]
const hasStairs = (level) => level?.rooms.some((r) => r.items.some((i) => i.type === 'stairs'))
function App({ initial, library, storageOK }) {
  const [building, startBuilding] = useState(0)
  const [project, setProject] = useState(initial),
    [all, setAll] = useState(library)
  const [live] = useState(createLiveSession)
  const [incoming, reviewIncoming] = useState(null)
  const session = useSyncExternalStore(live.subscribe, live.getSnapshot)
  useLayoutEffect(() => {
    live.setScope(project.id)
    reviewIncoming(null)
  }, [live, project.id])
  useEffect(() => () => live.end(), [live])
  const [view, setView] = useState('plan'),
    [floorId, floorTo] = useState(''),
    [sel, setSel] = useState({})
  const [units, setUnit] = useState(() => {
    try {
      return localStorage.getItem('sf-unit') === 'ft' ? 'ft' : 'm'
    } catch {
      return 'm'
    }
  })
  const [menu, setMenu] = useState(''),
    [modal, setModal] = useState(''),
    [message, say] = useState(''),
    [state, setState] = useState('Saving')
  const [measured, setMeasured] = useState(false)
  const [fit, fitTo] = useState(0),
    [drawer, show] = useState(false),
    [note, setNote] = useState(null),
    [outline, setOutline] = useState(null)
  const [requestTool, request] = useState(null),
    [mark, setMark] = useState(null)
  const undo = useRef([]),
    redo = useRef([]),
    timer = useRef(),
    file = useRef(),
    plate = useRef()
  const floor = project.floors.find((f) => f.id === floorId) || project.floors[0]
  const formRoom = floor.rooms.find((r) => r.id === sel.room) ?? floor.rooms[0]
  const mobile = () => window.matchMedia('(max-width: 760px)').matches
  const select = (s, reveal = false) => {
    setSel(s)
    show(!!reveal && mobile())
  }
  const toast = (t) => {
    say(t)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => say(''), 3400)
  }
  const open = (name) => {
    if (name !== 'lidar') reviewIncoming(null)
    setMenu('')
    setModal(name)
    if (name) show(false)
  }
  const close = () => open('')
  const toggle = (name) => setMenu(menu === name ? '' : name)
  const reset = () => {
    select({})
    request(null)
    fitTo((i) => i + 1)
  }
  const switchFloor = (id) => {
    floorTo(id)
    setView('plan')
    reset()
    close()
  }
  const setUnits = (u) => {
    setUnit(u)
    try {
      localStorage.setItem('sf-unit', u)
    } catch {}
  }
  const go = (t) => {
    startBuilding(0)
    setView(t)
    show(false)
    setMenu('')
    request(null)
    if (t !== 'plan') setSel({})
  }
  async function loadEntry(entry) {
    try {
      activate(await fetchProject(entry))
    } catch {
      toast('Could not open this local project. Import a backup or reload to refresh the list.')
    }
  }
  function activate(p) {
    undo.current = []
    redo.current = []
    try {
      localStorage.setItem('sf-project', p.id)
    } catch {}
    setProject(p)
    switchFloor(p.floors[0].id)
  }
  function update(patch) {
    undo.current = [...undo.current.slice(-59), project]
    redo.current = []
    setProject({ ...project, ...patch })
  }
  function buildFloors(floors, demo) {
    const source = demo || project
    // Validate a complete round trip before committing any rotations.
    readProject({ ...source, floors })
    if (demo) {
      activate({ ...demo, floors })
      undo.current = [demo]
    } else update({ floors })
    close()
    reset()
    go('scene')
    startBuilding(building + 1)
    toast('Aligned ' + floors.length + ' floors. Undo restores the original positions.')
  }
  function applyExterior(exterior, demo) {
    const source = demo || project
    const next = { ...source, exterior }
    if (demo) {
      activate(next)
      undo.current = [demo]
    } else update({ exterior })
    close()
    reset()
    go('scene')
    startBuilding(building + 1)
    toast(
      exterior
        ? 'Exterior fitted to the floor plans. Undo to restore the previous model.'
        : 'Removed the exterior. Undo to restore it.',
    )
  }
  function reviewStairs(scanned, destination) {
    if (destination === 'new' || !hasStairs(scanned)) return
    const i = destination === 'level' ? project.floors.length : project.floors.indexOf(floor)
    if (hasStairs(project.floors[i - 1]) || hasStairs(project.floors[i + 1])) open('stairs')
  }
  function history(prev, next) {
    if (!prev.current.length) return
    next.current.push(project)
    const p = prev.current.pop()
    setProject(p)
    if (!p.floors.some((f) => f.id === floor.id)) switchFloor(p.floors[0].id)
    else select({})
  }
  const modify = (f) => update({ floors: replace(project.floors, f) })
  function inspect(id, selection) {
    switchFloor(id)
    select(selection, true)
    if (selection.room) request({ type: 'focus', id: selection.room })
  }
  function changeLevel(id) {
    floorTo(id)
    reset()
    close()
  }
  const placeFloor = (direction) => {
    const floors = reorderFloor(project.floors, floor.id, direction)
    if (floors !== project.floors) update({ floors })
  }
  function restore() {
    const result = restoreLayout(floor)
    if (result.error) {
      toast(result.error)
      return false
    }
    modify(result.floor)
    reset()
    toast('Restored the saved layout. Undo to return to your changes.')
    return true
  }
  function saveRoom(r) {
    const err = roomError(r, floor.rooms)
    if (err) {
      toast(err)
      return false
    }
    modify({ ...floor, rooms: replace(floor.rooms, r) })
    return true
  }
  function insert(r) {
    if (floor.rooms.length >= 500) return toast('This floor is full. Add another floor.')
    const next = outline && !measured ? r : attach(r, floor.rooms)
    const err = roomError(next, floor.rooms)
    if (err) return toast(err)
    modify({ ...floor, rooms: [...floor.rooms, next] })
    go('plan')
    reset()
    setSel({ room: next.id })
    close()
  }

  function duplicate(r) {
    if (floor.rooms.length >= 500) return toast('This floor is full. Add another floor.')
    const copy = {
      ...r,
      id: uid(),
      name: r.name + ' copy',
      notes: [],
      items: r.items.map((i) => ({ ...i, id: uid() })),
      openings: r.openings.map((o) => ({ ...o, id: uid() })),
    }
    let next = attach(copy, floor.rooms)
    if (roomError(next, floor.rooms)) next = move(next, 0.3, 0)
    modify({ ...floor, rooms: [...floor.rooms, next] })
    reset()
    setSel({ room: copy.id })
  }
  function addMergedRooms(rooms, destination, title) {
    const here = destination === 'current'
    const combined = here ? [...floor.rooms] : []
    if (!rooms.length || combined.length + rooms.length > 500)
      return 'Choose a floor with space for all the rooms.'
    if (destination === 'level' && project.floors.length >= 50)
      return 'This project has reached 50 floors.'
    // Validate the entire candidate before making any change to the live floor.
    for (const r of rooms) {
      const error = roomError(r, combined)
      if (error) return r.name + ' · ' + error
      combined.push(r)
    }
    if (here) {
      modify({ ...floor, rooms: combined })
      switchFloor(floor.id)
    } else if (destination === 'level') newLevel(newFloor(title, combined))
    else {
      const fresh = newProject(title)
      fresh.floors[0].rooms = combined
      activate(fresh)
    }
    reviewStairs({ rooms }, destination)
    toast(
      (rooms.length === 1 ? 'Added one room' : 'Merged ' + rooms.length + ' rooms') +
        '. Check dimensions and door swings on site.',
    )
  }
  function addScan(r, destination) {
    const here = destination === 'current'
    if (here && floor.rooms.length >= 500) return 'This floor is full. Select another destination.'
    if (destination === 'level' && project.floors.length >= 50)
      return 'This project has reached 50 floors.'
    // Independent scans have unrelated origins. Leave a visible gap
    // so doors never join existing walls until the room is positioned by hand.
    const next = here && floor.rooms.length ? move(attach(r, floor.rooms), 0.35, 0) : r
    const error = roomError(next, here ? floor.rooms : [])
    if (error) return error
    if (next.points.some((p) => Math.max(Math.abs(p.x), Math.abs(p.y)) > 10000))
      return 'Room is outside the plan. Choose another destination.'
    if (here) {
      modify({ ...floor, rooms: [...floor.rooms, next] })
      switchFloor(floor.id)
    } else if (destination === 'level') {
      newLevel(newFloor('Floor ' + (project.floors.length + 1), [next]))
    } else {
      const fresh = newProject(r.name)
      fresh.floors[0].rooms = [next]
      activate(fresh)
    }
    select({ room: next.id })
    request({ type: 'focus', id: next.id })
    reviewStairs({ rooms: [next] }, destination)
    toast(
      here && floor.rooms.length
        ? 'Room added beside the plan. Drag it into position.'
        : 'Room added. Check dimensions before estimating.',
    )
  }
  const addRoom = (p, measured = false) => {
    setMeasured(measured)
    setOutline(p || null)
    open('room')
  }
  function remove() {
    if (sel.wall != null) return toast('A room needs a closed outline. Select the room to delete it.')
    if (sel.dim) modify({ ...floor, dimensions: floor.dimensions.filter((a) => a.id !== sel.dim) })
    else if (sel.room) {
      const r = floor.rooms.find((r) => r.id === sel.room)
      if (!r) return
      if (sel.item) saveRoom({ ...r, items: r.items.filter((i) => i.id !== sel.item) })
      else if (sel.opening) saveRoom({ ...r, openings: r.openings.filter((o) => o.id !== sel.opening) })
      else {
        if (r.notes.length && !confirm('Delete this room and its field notes?')) return
        modify({ ...floor, rooms: floor.rooms.filter((a) => a !== r) })
      }
    }
    select({})
  }
  const editNote = (room, data) => {
    setNote({ room, data })
    open('note')
  }
  function saveNote(r, n) {
    const rooms = floor.rooms.map((a) => {
      if (a.id !== note.room.id && a !== r) return a
      const notes = a.notes.filter((x) => x.id !== note.data.id)
      if (a === r && n) notes.push(n)
      return { ...a, notes }
    })
    modify({ ...floor, rooms })
  }
  function newLevel(f) {
    if (project.floors.length >= 50) return toast('This project has reached 50 floors.')
    update({ floors: [...project.floors, f] })
    switchFloor(f.id)
  }
  function capture({ rooms, underlay, automatic = false, furnish = false }) {
    const append = !!(floor.rooms.length || floor.underlay || floor.dimensions.length)
    if (project.floors.length >= 50 && append)
      return alert('This project already has 50 floors. Trace into a new project instead.')
    const detected = rooms.map(({ kind, name, points, openings = [] }) => ({
      ...room(
        kind || Object.keys(types).find((k) => name.toLowerCase().includes(k)) || 'other',
        points,
        name,
      ),
      openings: openings.map((o) => ({ ...o, id: uid() })),
    }))
    const rs = furnish ? furnishRooms(detected) : detected
    for (const r of rs) {
      const error = roomError(r, rs)
      if (error) return alert(r.name + ' — ' + error)
    }
    const f = {
      ...newFloor(
        (automatic ? 'Scanned plan ' : 'Traced plan ') + (project.floors.length + Number(append)),
        rs,
      ),
      underlay: automatic ? { ...underlay, hidden: true } : underlay,
    }
    if (append) newLevel(f)
    else {
      modify({ ...floor, rooms: rs, underlay: f.underlay })
      switchFloor(floor.id)
    }
    live.publishRooms(rs)
    toast(
      'Added ' +
        rs.length +
        (rs.length === 1 ? ' room. ' : ' rooms. ') +
        (automatic
          ? 'Check measurements against the plan image in View options.'
          : 'View options can hide the plan image.'),
    )
  }
  async function exportCad(format) {
    setMenu('')
    try {
      const { exportDXF, exportIFC } = await import('./cad.js')
      const dxf = format === 'dxf'
      const content = dxf ? exportDXF(floor, units) : exportIFC(project)
      const filename = project.name + (dxf ? ' - ' + floor.name : '') + '.' + format
      download(new Blob([content], { type: 'application/octet-stream' }), filename)
    } catch (error) {
      console.error(error)
      toast('Could not export ' + format.toUpperCase() + '. Save a project backup and retry.')
    }
  }
  const backup = () =>
    download(
      new Blob([JSON.stringify({ sitefold: 1, project })], { type: 'application/json' }),
      project.name + '.sitefold',
    )
  async function load(e) {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    try {
      if (
        f.size > 150000000 &&
        !confirm('This project exceeds 150 MB and may need a lot of memory. Continue importing?')
      )
        return
      const data = JSON.parse(await f.text())
      if (data.sitefold !== 1) throw Error('Select a .sitefold file.')
      const p = readProject(data.project)
      activate(p)
      toast('Project imported as a new copy.')
    } catch {
      toast('Unable to open the backup. Check that it is a valid Sitefold project.')
    }
  }
  // Invalidate the prior "Saved" status before a newly merged or redone
  // floor can be painted. Only the matching IndexedDB transaction restores it.
  useLayoutEffect(() => {
    document.title = project.name + ' · Sitefold'
    setAll((old) => [project, ...old.filter((p) => p.id !== project.id)])
    if (!storageOK) {
      setState('Export to save')
      return
    }
    let current = true
    setState('Saving')
    persist(project)
      .then(() => {
        if (current) setState('Saved')
        setAll((list) => list.map((p) => (p === project ? { name: p.name, id: p.id } : p)))
      })
      .catch((error) => {
        if (current) {
          setState('Export to save')
          toast(
            error?.message?.includes('another tab')
              ? error.message
              : 'Storage unavailable. Export a project backup to keep your work.',
          )
        }
      })
    return () => {
      current = false
    }
  }, [project])
  useEffect(() => {
    if (state !== 'Export to save') return
    const warn = (e) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [state])
  useEffect(() => {
    const keys = (e) => {
      if (e.target.matches('input,textarea,select') || modal || document.querySelector('dialog[open]'))
        return
      if (e.ctrlKey || e.metaKey) {
        if (['z', 'y', 's', 'k'].includes(e.key.toLowerCase())) e.preventDefault()
        if (e.key.toLowerCase() === 'k') open('commands')
        else if (e.key.toLowerCase() === 's') backup()
        else if (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
          history(redo, undo)
        else if (e.key.toLowerCase() === 'z') history(undo, redo)
      } else if (e.key === 'Delete' && view === 'plan') remove()
      else if (e.key === '?') open('help')
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const common = {
    project,
    floor,
    units,
    setUnits,
    open,
    select,
    sel,
    modify,
    saveRoom,
    remove,
    editNote,
    addRoom,
    duplicate,
    switchFloor: view === 'scene' ? changeLevel : switchFloor,
    placeFloor,
    focusRoom: (id) => {
      go('plan')
      select({ room: id })
      request({ type: 'focus', id })
    },
    request,
    toast,
    removeFloor: () => {
      if (project.floors.length < 2 || !confirm('Delete ' + floor.name + ' and its rooms?')) return
      const floors = project.floors.filter((f) => f !== floor)
      update({ floors })
      switchFloor(floors[0].id)
    },
  }
  useEffect(() => {
    if (!mark || !plate.current) return
    const finished = mark === 'finishes'
    exportGraphic(
      plate.current.querySelector('svg'),
      project.name + ' - ' + floor.name + (finished ? ' - Finishes' : ''),
      finished ? 'svg' : mark,
      toast,
    )
    setMark(null)
  }, [mark])
  const report = ['report', 'planPrint'].includes(modal)
  return (
    <>
      <div className={'sf-app view-' + view + (report ? ' printing' : '')}>
        <header className="sf-head">
          <div className="sf-brand">
            <Logo />
            <b>Sitefold</b>
          </div>
          <div className="sf-project">
            <button onClick={() => toggle('projects')} title="Projects">
              <span>{project.name}</span>
              {(session.status === 'connected' || session.inbox.length > 0) && (
                <b className="sf-on-air">{session.inbox.length || 'Live'}</b>
              )}
              <ChevronDown size={15} />
            </button>
            {menu === 'projects' && (
              <Menu close={() => setMenu('')}>
                <Choice icon={FolderPlus} onClick={() => open('new')}>
                  New project
                </Choice>
                <Choice icon={FilePenLine} onClick={() => open('edit')}>
                  Project details
                </Choice>
                <Choice
                  icon={Upload}
                  onClick={() => {
                    setMenu('')
                    file.current.click()
                  }}
                >
                  Import backup
                </Choice>
                <Choice icon={Pencil} onClick={() => open('walk')}>
                  Measure walls
                </Choice>
                <Choice icon={ScanLine} onClick={() => open('capture')}>
                  Scan or trace plan
                </Choice>
                <Choice icon={Scan} onClick={() => open('lidar')}>
                  {captureLabel}
                </Choice>
                <Choice icon={Building2} onClick={() => open('stairs')}>
                  Align by stairs
                </Choice>
                <Choice icon={Image} onClick={() => open('exterior')}>
                  Exterior photos
                </Choice>
                <Choice icon={Box} onClick={() => open('photogrammetry')}>
                  Photogrammetry
                </Choice>
                <Choice icon={Layers} onClick={() => open('studio')}>
                  Project studio
                </Choice>
                <Choice icon={Layers} onClick={() => open('studio-live')}>
                  Live scan{session.inbox.length ? ' · ' + session.inbox.length + ' pending' : ''}
                </Choice>
                <Choice icon={ListChecks} onClick={() => open('review')}>
                  Plan review
                </Choice>
                <Choice icon={Search} onClick={() => open('commands')}>
                  Find rooms & commands
                </Choice>
                <Choice
                  icon={House}
                  onClick={() => {
                    const demo = exampleProject()
                    demo.name = 'Willow Residence · Example'
                    activate(demo)
                  }}
                >
                  Open example copy
                </Choice>
                <hr />
                <small>On this device</small>
                {all.map((p) => (
                  <Choice
                    key={p.id}
                    icon={p.id === project.id ? Check : FolderOpen}
                    active={p.id === project.id}
                    onClick={() => (p.id === project.id ? setMenu('') : loadEntry(p))}
                  >
                    {p.name}
                  </Choice>
                ))}
                <hr />
                <Choice icon={CircleHelp} onClick={() => open('help')}>
                  Help & shortcuts
                </Choice>
              </Menu>
            )}
          </div>
          <nav>
            {tabs.map(([t, I, n]) => (
              <button
                key={t}
                className={view === t ? 'active' : ''}
                onClick={() => go(t)}
                aria-pressed={view === t}
              >
                <I size={17} />
                {n}
              </button>
            ))}
          </nav>
          <div className="sf-actions">
            <Icon
              className="sf-find"
              title="Find rooms and commands (Ctrl/⌘ K)"
              icon={Search}
              onClick={() => open('commands')}
            />
            <span
              className={'sf-save ' + (state.includes('Export') ? 'warn' : '')}
              title={state === 'Saved' ? 'Saved in this browser' : state}
              aria-label={state}
            >
              {state === 'Saved' ? <Check size={14} /> : <HardDrive size={14} />}
              {state}
            </span>
            <Icon
              icon={Undo2}
              title="Undo"
              onClick={() => history(undo, redo)}
              disabled={!undo.current.length}
            />
            <Icon
              icon={Redo2}
              title="Redo"
              onClick={() => history(redo, undo)}
              disabled={!redo.current.length}
            />
            <div className="sf-export">
              <button className="sf-primary" aria-label="Export" onClick={() => toggle('export')}>
                <Download size={17} />
                <span>Export</span>
                <ChevronDown size={13} />
              </button>
              {menu === 'export' && (
                <Menu close={() => setMenu('')}>
                  <Choice icon={Printer} onClick={() => open('planPrint')}>
                    Floor plans · PDF
                  </Choice>
                  <Choice icon={FileText} onClick={() => open('report')}>
                    Site report · PDF
                  </Choice>
                  {['png', 'svg'].map((fmt) => (
                    <Choice
                      key={fmt}
                      icon={Image}
                      disabled={!floor.rooms.length}
                      onClick={() => {
                        setMark(fmt)
                        setMenu('')
                      }}
                    >
                      {floor.name} · {fmt.toUpperCase()}
                    </Choice>
                  ))}
                  <Choice
                    icon={Image}
                    disabled={!floor.rooms.length}
                    onClick={() => {
                      setMark('finishes')
                      setMenu('')
                    }}
                  >
                    Finish plan · SVG
                  </Choice>
                  <Choice
                    icon={DraftingCompass}
                    disabled={!floor.rooms.length}
                    onClick={() => exportCad('dxf')}
                  >
                    Current floor · DXF
                  </Choice>
                  <Choice
                    icon={Building2}
                    disabled={!project.floors.some((f) => f.rooms.length)}
                    onClick={() => exportCad('ifc')}
                  >
                    All spaces · IFC
                  </Choice>
                  <Choice
                    icon={Box}
                    disabled={!project.floors.some((f) => f.rooms.length)}
                    onClick={() => open('glb')}
                  >
                    3D building · GLB
                  </Choice>
                  <Choice
                    icon={Calculator}
                    onClick={() => {
                      go('estimate')
                      toast('Use Print / PDF or CSV in the estimate.')
                    }}
                  >
                    Estimate
                  </Choice>
                  <hr />
                  <Choice
                    icon={FileJson}
                    onClick={() => {
                      backup()
                      setMenu('')
                    }}
                  >
                    Project backup
                  </Choice>
                </Menu>
              )}
            </div>
          </div>
        </header>
        {state === 'Export to save' && (
          <div className="sf-storage-alert" role="alert">
            Local saving unavailable. <button onClick={backup}>Download backup</button>
          </div>
        )}
        <main className="sf-work">
          {view !== 'estimate' && view !== 'compare' && (
            <>
              <button
                className="sf-drawer-trigger sf-float"
                onClick={() => show(!drawer)}
                aria-label="Rooms and floor settings"
              >
                <PanelLeft size={17} />
                {view === 'plan' && Object.values(sel).some(Boolean) ? 'Selection' : floor.name}
              </button>
              {drawer && (
                <button className="sf-scrim" aria-label="Close sidebar" onClick={() => show(false)}>
                  <X size={20} />
                </button>
              )}
              <div className={'sf-drawer ' + (drawer ? 'open' : '')}>
                <Sidebar
                  {...common}
                  select={(s) => {
                    setSel(s)
                    if (view !== 'plan') go('plan')
                    if (mobile() && !s.room) show(false)
                  }}
                />
              </div>
            </>
          )}
          {view === 'plan' && (
            <Plan {...common} fitKey={fit} visible={!modal && !drawer} requestTool={requestTool} />
          )}
          {view === 'scene' && (
            <div className="sf-scene-wrap">
              <Suspense
                fallback={
                  <div className="sf-none" role="status">
                    Preparing 3D view…
                  </div>
                }
              >
                <Scene
                  key={project.id + '-' + building}
                  building={building}
                  alignStairs={() => open('stairs')}
                  editExterior={() =>
                    open(project.exterior?.version === 2 ? 'photogrammetry' : 'exterior')
                  }
                  exportBuilding={() => open('glb')}
                  project={project}
                  floor={floor}
                  units={units}
                  onFloor={changeLevel}
                  onClose={() => go('plan')}
                />
              </Suspense>
            </div>
          )}
          {view === 'notes' && (
            <Notes
              {...common}
              showPin={(r, n) => {
                go('plan')
                setSel({ room: r.id })
                toast(n.title)
              }}
            />
          )}
          {view === 'estimate' && <Estimate project={project} units={units} update={update} />}
          {view === 'compare' && (
            <Suspense
              fallback={
                <div className="sf-none" role="status">
                  Loading comparison…
                </div>
              }
            >
              <Compare
                key={floor.id}
                project={project}
                floor={floor}
                units={units}
                onFloor={changeLevel}
                saveBaseline={(name) => {
                  modify({ ...floor, baseline: snapshot(floor, name) })
                  toast('Saved a layout for comparison.')
                }}
                clearBaseline={() => {
                  const { baseline, ...rest } = floor
                  modify(rest)
                  toast('Removed the comparison layout.')
                }}
                restoreBaseline={restore}
                onClose={() => go('plan')}
              />
            </Suspense>
          )}
        </main>
      </div>
      <input hidden ref={file} type="file" accept=".sitefold,application/json" onChange={load} />
      {mark && (
        <div hidden ref={plate}>
          <Plate floor={floor} units={units} style={mark === 'finishes' ? 'finishes' : 'zones'} />
        </div>
      )}
      {report && (
        <Report project={project} units={units} close={close} onlyPlan={modal === 'planPrint'} />
      )}
      {modal === 'walk' && <WallWalk units={units} onDone={(p) => addRoom(p, true)} onClose={close} />}
      {modal === 'capture' && <Capture units={units} onClose={close} onCapture={capture} />}
      {modal === 'lidar' && (
        <Suspense
          fallback={
            <div className="sf-toast" role="status">
              Opening scanner…
            </div>
          }
        >
          <Lidar
            live={live}
            initialLive={incoming}
            floor={floor}
            units={units}
            close={close}
            addScan={addScan}
            addMergedRooms={addMergedRooms}
            addBuilding={(name, floors) => buildFloors(floors, newProject(name))}
          />
        </Suspense>
      )}
      {modal === 'validate' && (
        <Modal title="Verify measurements" close={close} wide>
          <Suspense fallback={<div role="status">Opening measurement check…</div>}>
            <MeasurementCheck
              project={project}
              floor={floor}
              room={formRoom}
              units={units}
              close={close}
            />
          </Suspense>
        </Modal>
      )}
      {modal === 'sheets' && (
        <Modal title="Elevations and sections" close={close} wide>
          <Suspense fallback={<div role="status">Preparing drawings…</div>}>
            <BuildingSheets project={project} floor={floor} units={units} close={close} />
          </Suspense>
        </Modal>
      )}
      {modal === 'forms' && (
        <Modal title="Architectural forms" close={close} wide>
          {formRoom ? (
            <Suspense fallback={<div role="status">Opening design tools…</div>}>
              <FormStudio
                key={formRoom.id}
                project={project}
                floor={floor}
                room={formRoom}
                units={units}
                close={close}
                apply={(next) => {
                  readProject({ ...project, floors: replace(project.floors, next) })
                  modify(next)
                  reset()
                  go('plan')
                  close()
                }}
              />
            </Suspense>
          ) : (
            <p>Add a room first to design architectural forms.</p>
          )}
        </Modal>
      )}
      {modal === 'twin' && (
        <Modal title="Digital twin" close={close} wide>
          <Suspense fallback={<div role="status">Opening viewer…</div>}>
            <TwinStudio project={project} floor={floor} units={units} close={close} />
          </Suspense>
        </Modal>
      )}
      {(modal === 'studio' || modal.startsWith('studio-')) && (
        <Suspense
          fallback={
            <div className="sf-toast" role="status">
              Opening studio…
            </div>
          }
        >
          <FieldStudio
            live={live}
            onReview={(entry) => {
              reviewIncoming(entry)
              open('lidar')
            }}
            project={project}
            floor={floor}
            units={units}
            close={close}
            open={(name, id) => {
              if (id) select({ room: id })
              if (name === 'notes' || name === 'estimate') {
                close()
                go(name)
                return
              }
              open(name)
            }}
            selected={sel.room}
            initial={modal.split('-')[1]}
            jump={(floorId, room) => {
              switchFloor(floorId)
              select({ room })
              request({ type: 'focus', id: room })
            }}
            apply={(patch, message, done) => {
              update(patch)
              if (done) {
                close()
                reset()
                go('plan')
                toast(message)
              }
            }}
          />
        </Suspense>
      )}
      {modal === 'review' && (
        <Suspense
          fallback={
            <div className="sf-toast" role="status">
              Reviewing plans…
            </div>
          }
        >
          <PlanReview project={project} floor={floor} units={units} close={close} inspect={inspect} />
        </Suspense>
      )}
      {modal === 'photogrammetry' && (
        <Suspense
          fallback={
            <div className="sf-toast" role="status">
              Preparing photogrammetry…
            </div>
          }
        >
          <Photogrammetry
            project={project}
            close={close}
            apply={applyExterior}
            backup={backup}
            scan={() => open('lidar')}
          />
        </Suspense>
      )}
      {modal === 'exterior' && (
        <Suspense
          fallback={
            <div className="sf-toast" role="status">
              Opening photo editor…
            </div>
          }
        >
          <Exterior
            {...{ units, close }}
            project={project.exterior?.version === 2 ? { ...project, exterior: null } : project}
            apply={applyExterior}
            scan={() => open('lidar')}
            multiView={() => open('photogrammetry')}
          />
        </Suspense>
      )}
      {(modal === 'stairs' || modal === 'glb') && (
        <Suspense
          fallback={
            <div className="sf-toast" role="status">
              Preparing building…
            </div>
          }
        >
          {modal === 'stairs' ? (
            <StairReview
              project={project}
              units={units}
              close={close}
              apply={buildFloors}
              place={(id) => {
                switchFloor(id)
                request({ type: 'stairs' })
              }}
              draw={(id) => {
                switchFloor(id)
                addRoom()
              }}
              addFloor={() => open('floor')}
            />
          ) : (
            <BuildingDownload
              project={project}
              units={units}
              close={close}
              align={() => open('stairs')}
            />
          )}
        </Suspense>
      )}
      {modal === 'align' && (
        <AlignFloor
          stairs={() => open('stairs')}
          project={project}
          floor={floor}
          units={units}
          close={close}
          apply={(next) => {
            modify(next)
            switchFloor(next.id)
            toast('Aligned ' + next.name + '. Undo to revert.')
          }}
        />
      )}
      {modal === 'commands' && (
        <Commands
          project={project}
          floor={floor}
          units={units}
          close={close}
          tabs={tabs}
          open={open}
          go={go}
          backup={backup}
          inspect={inspect}
          switchFloor={switchFloor}
          exportCad={exportCad}
          exportBuilding={() => open('glb')}
          tool={(type) => {
            go('plan')
            request({ type })
          }}
          onRoom={() => addRoom()}
        />
      )}
      {modal === 'note' && (
        <NoteEditor
          rooms={floor.rooms}
          initial={note}
          close={close}
          save={saveNote}
          remove={() => saveNote(null, null)}
          toast={toast}
        />
      )}
      {modal === 'room' && (
        <RoomForm
          measure={() => open('walk')}
          units={units}
          outline={outline}
          close={close}
          insert={insert}
          draw={() => {
            close()
            go('plan')
            request({ type: 'wall' })
          }}
        />
      )}
      {['edit', 'new', 'floor', 'renameFloor', 'copyFloor'].includes(modal) && (
        <ProjectForm
          mode={modal}
          project={project}
          floor={floor}
          close={close}
          submit={(data) => {
            if (modal === 'new') activate(newProject(data.name, data.address, data.client))
            if (modal === 'edit') update(data)
            if (modal === 'floor') newLevel(newFloor(data.name))
            if (modal === 'copyFloor') newLevel(copyFloor(floor, data.name, !!data.furnished))
            if (modal === 'renameFloor') modify({ ...floor, name: data.name })
            close()
          }}
          remove={async () => {
            if (!confirm('Permanently remove this local project and all its photos?')) return
            try {
              if (storageOK) await persist(project, true)
            } catch {
              return toast('Could not remove project.')
            }
            const rest = all.filter((a) => a.id !== project.id)
            setAll(rest)
            await loadEntry(rest[0] || newProject('Untitled project'))
          }}
        />
      )}
      {modal === 'help' && (
        <Modal title="Working in Sitefold" close={close}>
          <div className="sf-help">
            <p>
              Start a project or import a backup from the project menu. Choose Scan or trace plan, mark
              a known distance, then detect rooms or trace by hand. Use a straight, high-contrast
              drawing with mostly horizontal and vertical walls. Check the suggested rooms and openings.
            </p>
            <p>
              Use Ctrl/⌘ K to find rooms and commands. Compare saves a reference layout for one floor.
              Review plans to check doors, furniture and wall alignment before sharing.
            </p>
            <p>
              Select a wall to drag it or enter an offset. Shared walls move together. Choose a room to
              drag it or adjust individual corners. Add a door on a shared wall only once. Double-check
              measurements before ordering.
            </p>
            <p>
              For a measured outline, choose Measure walls. Enter wall lengths and headings as you move
              around the room, then close it and check the final distance.
            </p>
            <p>
              Use a wheel or pinch to zoom. Hold Space to pan. First select a room to move it. On small
              screens use Selection to edit its properties.
            </p>
            <p>
              <b>V</b> select · <b>W</b> draw · <b>R</b> room · <b>D</b> door · <b>F</b> furniture ·{' '}
              <b>M</b> measure · <b>N</b> note · <b>0</b> fit · <b>Esc</b> cancel
            </p>
            <p>
              Export the current floor as DXF in millimetres or all floor spaces as IFC in metres.
              Projects autosave in this browser only. Use Export → Project backup before clearing site
              data or switching devices. Ctrl/⌘ S downloads a backup. Storage status is “{state}”.
            </p>
          </div>
        </Modal>
      )}
      {message && (
        <div className="sf-toast" role="status">
          {message}
        </div>
      )}
    </>
  )
}
function ProjectForm({ mode, project, floor, submit, close, remove }) {
  const edit = mode === 'edit',
    level = mode === 'floor' || mode === 'renameFloor' || mode === 'copyFloor'
  return (
    <Modal
      title={
        {
          new: 'New project',
          edit: 'Project details',
          floor: 'New floor',
          renameFloor: 'Rename floor',
          copyFloor: 'Duplicate floor',
        }[mode]
      }
      close={close}
    >
      <form
        className="sf-form"
        onSubmit={(e) => {
          e.preventDefault()
          const d = Object.fromEntries(new FormData(e.target))
          d.name = d.name.trim()
          if (d.name) submit(d)
        }}
      >
        <label>
          {level ? 'Floor name' : 'Project name'}
          <input
            name="name"
            required
            maxLength={70}
            pattern=".*\S.*"
            autoFocus
            defaultValue={
              edit
                ? project.name
                : mode === 'renameFloor'
                  ? floor.name
                  : mode === 'copyFloor'
                    ? floor.name.slice(0, 65) + ' copy'
                    : ''
            }
            placeholder={level ? 'First floor' : 'Project name'}
          />
        </label>
        {mode === 'copyFloor' && (
          <>
            <label className="sf-copy-option">
              <input type="checkbox" name="furnished" defaultChecked />
              Include furniture
            </label>
            <p className="sf-subtle">
              Copies rooms, finishes, openings and dimensions. Field notes, plan images and comparison
              layouts stay on the original floor.
            </p>
          </>
        )}
        {!level && (
          <>
            <label>
              Site address
              <input name="address" maxLength="160" defaultValue={edit ? project.address : ''} />
            </label>
            <label>
              Client
              <input name="client" maxLength="120" defaultValue={edit ? project.client : ''} />
            </label>
          </>
        )}
        <footer>
          {edit && (
            <button type="button" className="sf-link danger" onClick={remove}>
              Delete project
            </button>
          )}
          <button type="button" className="sf-secondary" onClick={close}>
            Cancel
          </button>
          <button className="sf-primary">
            {edit || mode === 'renameFloor' ? 'Save changes' : level ? 'Add floor' : 'Create project'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
function RoomForm({ outline, units, insert, close, draw, measure }) {
  const [kind, pick] = useState('living'),
    [name, rename] = useState(''),
    f = factor(units)
  const [error, setError] = useState('')
  return (
    <Modal title={outline ? 'Finish room' : 'Add room'} close={close}>
      <form
        className="sf-form"
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.target)
          const r = room(
            kind,
            outline || rect(0, 0, +data.get('w') / f, +data.get('d') / f),
            name.trim() || types[kind][0],
          )
          if (!validPoly(r.points)) return setError('Use a room area of at least 0.04 m².')
          insert(r)
        }}
      >
        <label>
          Room type
          <select value={kind} onChange={(e) => pick(e.target.value)}>
            {Object.entries(types).map(([k, [label]]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Room name
          <input
            placeholder={types[kind][0]}
            value={name}
            onChange={(e) => rename(e.target.value)}
            maxLength="65"
          />
        </label>
        {!outline ? (
          <div className="sf-pair">
            {['Width', 'Depth'].map((n, i) => (
              <label key={n}>
                {n} ({units})
                <input
                  type="number"
                  step="any"
                  min={0.1 * f}
                  max={200 * f}
                  name={i ? 'd' : 'w'}
                  required
                  defaultValue={units === 'm' ? (i ? 3 : 4) : i ? 10 : 12}
                />
              </label>
            ))}
          </div>
        ) : (
          <b>{areaText(area(outline), units)}</b>
        )}
        {error && <span className="danger">{error}</span>}
        {!outline && (
          <div className="sf-pair">
            <button type="button" className="sf-link" onClick={draw}>
              Draw on plan
            </button>
            <button type="button" className="sf-link" onClick={measure}>
              Measure walls
            </button>
          </div>
        )}
        <footer>
          <button type="button" onClick={close} className="sf-secondary">
            Cancel
          </button>
          <button className="sf-primary">Add room</button>
        </footer>
      </form>
    </Modal>
  )
}
function Logo() {
  return (
    <svg viewBox="0 0 40 40" width="32" height="32" aria-hidden="true">
      <rect width="40" height="40" rx="11" fill="#087c68" />
      <path d="m6 13 14-7 14 7-14 7z" fill="#fff" />
      <path d="m6 20 4-2 10 5 10-5 4 2-14 7z" fill="#a2f1d0" />
      <path d="m6 27 4-2 10 5 10-5 4 2-14 7z" fill="#fff" />
    </svg>
  )
}
async function start() {
  let library = [],
    storageOK = true,
    initial
  try {
    library = await projects()
    let last
    try {
      last = localStorage.getItem('sf-project')
    } catch {}
    if (library.length) initial = await fetchProject(library.find((p) => p.id === last) || library[0])
  } catch {
    storageOK = false
  }
  createRoot(document.querySelector('#root')).render(
    <App
      library={library}
      storageOK={storageOK}
      initial={initial || (nativeCapture ? newProject('My project') : exampleProject())}
    />,
  )
  if (
    process.env.NODE_ENV === 'production' &&
    'serviceWorker' in navigator &&
    location.protocol !== 'file:' &&
    !document.querySelector('meta[name="sitefold-engine"]')
  )
    navigator.serviceWorker.register('./sw.js').catch(() => {})
}
start()
