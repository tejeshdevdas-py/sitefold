// AutoCAD 2000 ASCII DXF. Keep all model-space and block coordinates in mm.
const layers = {
  0: [7, 25],
  'A-WALL': [7, 50],
  'A-DOOR': [3, 25],
  'A-GLAZ': [4, 18],
  'A-OPEN': [8, 18],
  'A-FURN': [8, 18],
  'A-ROOM': [7, 25],
  'A-AREA': [8, 18],
  'A-DIMS': [5, 13],
}
const mm = (value) => {
  if (!Number.isFinite(value)) throw new Error('Invalid DXF measurement.')
  return +(value * 1000).toFixed(6)
}
const angle = (value) => +(((value % 360) + 360) % 360).toFixed(8)
const position = (code, p) => [code, mm(p.x), code + 10, mm(-p.y), code + 20, 0]

// Keep names on a single record. Encode literal CAD escapes and Unicode using
// DXF's UTF-16 notation, including both halves of a surrogate pair.
function dxfText(value) {
  return String(value)
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(
      /[\\%\u0080-\uffff]/g,
      (s) => '\\U+' + s.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'),
    )
}

export function dxfDrawing(extents, unit, scale) {
  let serial = 1
  const next = () => (serial++).toString(16).toUpperCase()
  const tables = [],
    blocks = [],
    entities = []
  const { x, y, w, d } = extents
  function table(name, entries) {
    const handle = next()
    tables.push(0, 'TABLE', 2, name, 5, handle, 330, 0, 100, 'AcDbSymbolTable', 70, entries.length)
    if (name === 'DIMSTYLE') tables.push(100, 'AcDbDimStyleTable', 71, 1)
    for (const [subclass, fields, key = next()] of entries) {
      const code = name === 'DIMSTYLE' ? 105 : 5
      tables.push(0, name, code, key, 330, handle, 100, 'AcDbSymbolTableRecord')
      tables.push(100, 'AcDb' + subclass, ...fields)
    }
    tables.push(0, 'ENDTAB')
  }
  // Pair each DXF group code with its value for readability.
  // prettier-ignore
  table('VPORT', [['ViewportTableRecord', [
    2, '*Active', 70, 0, 10, 0, 20, 0, 11, 1, 21, 1,
    12, mm(x + w / 2), 22, mm(-y - d / 2),
    16, 0, 26, 0, 36, 1, 17, 0, 27, 0, 37, 0,
    40, mm(Math.max(w / 1.35, d) + 2), 41, 1.35, 42, 50,
    68, 1, 69, 2, 71, 0, 72, 100, 73, 1, 74, 3, 75, 0, 76, 0, 77, 0, 78, 0,
  ]]])
  table(
    'LTYPE',
    ['ByBlock', 'ByLayer', 'Continuous'].map((name) => [
      'LinetypeTableRecord',
      [2, name, 70, 0, 3, name === 'Continuous' ? 'Solid line' : '', 72, 65, 73, 0, 40, 0],
    ]),
  )
  table(
    'LAYER',
    Object.entries(layers).map(([name, [color, weight]]) => [
      'LayerTableRecord',
      [2, name, 70, 0, 62, color, 6, 'Continuous', 370, weight],
    ]),
  )
  const style = next()
  table('STYLE', [
    [
      'TextStyleTableRecord',
      [2, 'Standard', 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 150, 3, 'arial.ttf', 4, ''],
      style,
    ],
  ])
  table('VIEW', [])
  table('UCS', [])
  table('APPID', [['RegAppTableRecord', [2, 'ACAD', 70, 0]]])
  // 144 converts the native millimetre measurement to the displayed unit.
  // prettier-ignore
  table('DIMSTYLE', [['DimStyleTableRecord', [
    2, 'Standard', 70, 0, 3, '<> ' + unit, 40, 1, 41, 75, 42, 50,
    44, 75, 77, 1, 140, 140, 144, scale, 147, 35, 271, 2, 277, 2, 278, 46, 340, style,
  ]]])
  const records = []
  function drawing(target, owner) {
    function entity(type, layer, subclass, ...fields) {
      target.push(0, type, 5, next(), 330, owner, 100, 'AcDbEntity', 8, layer, 100, subclass, ...fields)
    }
    return {
      line(layer, a, b) {
        entity('LINE', layer, 'AcDbLine', ...position(10, a), ...position(11, b))
      },
      arc(layer, center, radius, start, end) {
        // prettier-ignore
        entity('ARC', layer, 'AcDbCircle', ...position(10, center), 40, mm(radius),
          100, 'AcDbArc', 50, angle(start), 51, angle(end))
      },
      text(layer, point, label, height, degrees = 0) {
        // prettier-ignore
        entity('TEXT', layer, 'AcDbText', ...position(10, point), 40, mm(height), 1, dxfText(label),
          50, angle(degrees), 7, 'Standard', 72, 1, ...position(11, point), 100, 'AcDbText', 73, 2)
      },
      outline(layer, points) {
        const vertices = points.flatMap((p) => [10, mm(p.x), 20, mm(-p.y)])
        entity('LWPOLYLINE', layer, 'AcDbPolyline', 90, points.length, 70, 1, ...vertices)
      },
      dimension(a, b, base, mid, render) {
        const name = '*D' + (records.length - 1)
        block(name, render)
        // Type 33 is an aligned dimension with its own rendered block.
        // prettier-ignore
        entity('DIMENSION', 'A-DIMS', 'AcDbDimension', 2, name, 3, 'Standard',
          ...position(10, base), ...position(11, mid), 70, 33, 71, 5, 1, '<>',
          100, 'AcDbAlignedDimension', ...position(13, a), ...position(14, b))
      },
    }
  }
  function block(name, render) {
    const key = next()
    records.push(['BlockTableRecord', [2, name], key])
    blocks.push(0, 'BLOCK', 5, next(), 330, key, 100, 'AcDbEntity', 8, 0, 100, 'AcDbBlockBegin')
    blocks.push(2, name, 70, render ? 1 : 0, 10, 0, 20, 0, 30, 0, 3, name, 1, '')
    if (render) render(drawing(blocks, key))
    blocks.push(0, 'ENDBLK', 5, next(), 330, key, 100, 'AcDbEntity', 8, 0, 100, 'AcDbBlockEnd')
    return key
  }
  const model = block('*Model_Space')
  block('*Paper_Space')
  function finish() {
    table('BLOCK_RECORD', records)
    const section = (name, body) =>
      '0\r\nSECTION\r\n2\r\n' +
      name +
      '\r\n' +
      body.join('\r\n') +
      (body.length ? '\r\n' : '') +
      '0\r\nENDSEC\r\n'
    // prettier-ignore
    const header = [
      9, '$ACADVER', 1, 'AC1015', 9, '$DWGCODEPAGE', 3, 'ANSI_1252', 9, '$HANDSEED', 5, next(),
      9, '$INSUNITS', 70, 4, 9, '$MEASUREMENT', 70, 1, 9, '$LUNITS', 70, 2, 9, '$LUPREC', 70, 2,
      9, '$INSBASE', 10, 0, 20, 0, 30, 0,
      9, '$EXTMIN', 10, mm(x - 1), 20, mm(-y - d - 1), 30, 0,
      9, '$EXTMAX', 10, mm(x + w + 1), 20, mm(-y + 1), 30, 0,
    ]
    return (
      section('HEADER', header) +
      section('CLASSES', []) +
      section('TABLES', tables) +
      section('BLOCKS', blocks) +
      section('ENTITIES', entities) +
      '0\r\nEOF\r\n'
    )
  }
  return { ...drawing(entities, model), finish }
}
