import { useState, useRef, useEffect } from 'react'
import {
  Search,
  Layers,
  MousePointer2,
  Ruler,
  ScanLine,
  Scan,
  Pentagon,
  FolderPlus,
  ListChecks,
  Download,
  Move,
  Copy,
  SquarePlus,
  ArrowUpRight,
  DoorOpen,
  BookOpen,
  DraftingCompass,
  Building2,
} from 'lucide-react'
import { Modal } from './ui.jsx'
import { captureLabel, nativeCameraRoom } from './native.js'
import { area, areaText } from './geometry.js'

export default function Commands({
  project,
  floor,
  units,
  tabs,
  close,
  open,
  go,
  backup,
  inspect,
  switchFloor,
  exportCad,
  exportBuilding,
  tool,
  onRoom,
}) {
  const [text, set] = useState('')
  const [focus, highlight] = useState(0)
  const list = useRef()
  const commands = [
    ['Plan review', ListChecks, () => open('review'), 'Check geometry and access'],
    ['Scan or trace plan', ScanLine, () => open('capture'), 'Image import'],
    [
      captureLabel,
      Scan,
      () => open('lidar'),
      nativeCameraRoom ? 'Camera · LiDAR · import scans' : 'Import camera or RoomPlan scans',
    ],
    ['Align by stairs', Building2, () => open('stairs'), 'Match staircases between floors'],
    ['Exterior photos', Building2, () => open('exterior'), 'Reconstruct facade and roof'],
    [
      'Photogrammetry',
      Building2,
      () => open('photogrammetry'),
      'Reconstruct a mesh from overlapping photos',
    ],
    ['Measure walls', Ruler, () => open('walk'), 'Measurements'],
    ['Project studio', Layers, () => open('studio'), 'Visits · changes · progress · time comparison'],
    [
      'Design assistant',
      DraftingCompass,
      () => open('studio-design'),
      'Furniture layouts and partitions',
    ],
    ['Sunlight', Layers, () => open('studio-light'), 'Daylight simulation'],
    ['Clearance', Ruler, () => open('studio-access'), 'Accessible space'],
    ['Cut list', DraftingCompass, () => open('studio-stock'), 'Tile and board quantities'],
    ['Photo inspection', ListChecks, () => open('studio-inspect'), 'Field observations'],
    ['Team changes', Layers, () => open('studio-crew'), 'Share and merge rooms'],
    ['Building links', Layers, () => open('studio-links'), 'Room graph · routes · floor spacing'],
    ['Digital twin', Building2, () => open('twin'), 'Gaussian splats'],
    ['Verify measurements', Ruler, () => open('validate'), 'Tape · laser · field check'],
    [
      'Architectural forms',
      DraftingCompass,
      () => open('forms'),
      'Vault · spiral staircase · arch · curved wall',
    ],
    ['Elevations and sections', Building2, () => open('sheets'), 'Drawing sheets · SVG'],
    ['Add room', SquarePlus, onRoom, 'R'],
    ['Draw walls', Pentagon, () => tool('wall'), 'W'],
    ['Place door', DoorOpen, () => tool('door'), 'D'],
    ...tabs.map(([id, Icon, label]) => [label, Icon, () => go(id), 'Workspace']),
    ['New project', FolderPlus, () => open('new'), 'Project'],
    ['New floor', Layers, () => open('floor'), 'Project'],
    ['Duplicate floor', Copy, () => open('copyFloor'), floor.name],
    ...(floor.rooms.length && project.floors.some((f) => f !== floor && f.rooms.length)
      ? [['Align floors', Move, () => open('align'), floor.name]]
      : []),
    ['Project backup', Download, backup, 'Ctrl / ⌘ S'],
    ...(floor.rooms.length
      ? [['Export DXF', DraftingCompass, () => exportCad('dxf'), floor.name]]
      : []),
    ...(project.floors.some((f) => f.rooms.length)
      ? [
          ['Export IFC', Building2, () => exportCad('ifc'), 'All spaces'],
          ['Export GLB', Building2, exportBuilding, '3D building · all floors'],
        ]
      : []),
    ['Help & shortcuts', BookOpen, () => open('help'), '?'],
    ...project.floors.flatMap((f) => [
      [f.name, Layers, () => switchFloor(f.id), 'Floor'],
      ...f.rooms.map((r) => [
        r.name,
        MousePointer2,
        () => inspect(f.id, { room: r.id }),
        f.name + ' · ' + areaText(area(r.points), units),
      ]),
    ]),
  ]
  const terms = text.trim().toLowerCase().split(/\s+/)
  const choices = commands
    .filter(([name, , , detail]) => terms.every((t) => (name + ' ' + detail).toLowerCase().includes(t)))
    .slice(0, 80)
  function run(i) {
    if (!choices[i]) return
    close()
    choices[i][2]()
  }
  useEffect(() => {
    list.current?.children[focus]?.scrollIntoView({ block: 'nearest' })
  }, [focus, text])
  return (
    <Modal title="Find rooms and commands" close={close}>
      <div className="sf-command">
        <label>
          <Search size={18} />
          <input
            autoFocus
            aria-label="Search rooms and commands"
            placeholder="Search rooms, floors and tools…"
            autoComplete="off"
            role="combobox"
            aria-controls="sf-command-list"
            aria-expanded="true"
            aria-activedescendant={choices.length ? 'sf-cmd-' + focus : undefined}
            value={text}
            onChange={(e) => {
              set(e.target.value)
              highlight(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                run(focus)
              }
              if (choices.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                e.preventDefault()
                highlight((focus + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length)
              }
            }}
          />
        </label>
        <div role="listbox" id="sf-command-list" ref={list} aria-label="Results">
          {choices.map(([name, Icon, , detail], i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === focus}
              id={'sf-cmd-' + i}
              key={i}
              onClick={() => run(i)}
              tabIndex={-1}
            >
              <Icon size={16} />
              <span>{name}</span>
              <small>{detail}</small>
              {focus === i && <ArrowUpRight size={14} />}
            </button>
          ))}
          {!choices.length && <p>No results. Try a room name or tool.</p>}
        </div>
      </div>
    </Modal>
  )
}
