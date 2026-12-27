import { area, bounds, clockwise, perimeter } from './geometry.js'

// STEP quoted strings are plain ASCII. Escape Unicode as code points, keeping
// apostrophes, literal backslashes and control characters out of the syntax.
function quoted(value) {
  let out = "'"
  for (const char of String(value)) {
    const n = char.codePointAt(0)
    if (char === "'") out += "''"
    else if (n < 32 || n === 127) out += ' '
    else if (n < 127 && char !== '\\') out += char
    else {
      const wide = n > 65535
      const hex = (n >= 0xd800 && n <= 0xdfff ? 0xfffd : n).toString(16).toUpperCase()
      out += (wide ? '\\X4\\' : '\\X2\\') + hex.padStart(wide ? 8 : 4, '0') + '\\X0\\'
    }
  }
  return out + "'"
}

function real(n) {
  if (!Number.isFinite(n)) throw new Error('Invalid IFC measurement.')
  return n
    .toFixed(9)
    .replace(/0+$/, '')
    .replace(/^-0\.$/, '0.')
}

// Re-exporting the same project should preserve GlobalIds. Derive a stable
// 128-bit identifier for each product/relationship, then encode as IFC base64.
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
function globalId(key) {
  let value = 0x6c62272e07bb014262b821756295c58dn
  for (const char of key) {
    value = BigInt.asUintN(128, (value ^ BigInt(char.codePointAt(0))) * 0x1000000000000000000013bn)
  }
  let result = ''
  for (let i = 0; i < 22; i++, value >>= 6n) result = alphabet[Number(value & 63n)] + result
  return quoted(result)
}

// Spatial exchange only. The plan describes room boundaries, not wall
// constructions, exact floor-to-floor heights or surveyed site coordinates.
export function exportIFC(project) {
  const rows = []
  function add(name, ...args) {
    const ref = '#' + (rows.length + 1)
    rows.push(ref + '=' + name + '(' + args.join(',') + ');')
    return ref
  }
  const id = (key) => globalId((project.id || 'sitefold') + ':' + key)
  const list = (refs) => '(' + refs.join(',') + ')'
  const point = (...coords) => add('IFCCARTESIANPOINT', list(coords.map(real)))
  const axis = (x, y, z) => add('IFCAXIS2PLACEMENT3D', point(x, y, z), '$', '$')
  const origin = axis(0, 0, 0)
  const up = add('IFCDIRECTION', '(0.,0.,1.)')
  const context = add('IFCGEOMETRICREPRESENTATIONCONTEXT', '$', "'Model'", '3', '1.E-7', origin, '$')
  const unit = (kind, type) => add('IFCSIUNIT', '*', '.' + kind + 'UNIT.', '$', '.' + type + '.')
  const units = add(
    'IFCUNITASSIGNMENT',
    list([
      unit('LENGTH', 'METRE'),
      unit('AREA', 'SQUARE_METRE'),
      unit('VOLUME', 'CUBIC_METRE'),
      unit('PLANEANGLE', 'RADIAN'),
    ]),
  )
  const name = quoted(project.name || 'Sitefold project')
  const root = add('IFCPROJECT', id('project'), '$', name, '$', '$', '$', '$', list([context]), units)
  const siteAt = add('IFCLOCALPLACEMENT', '$', origin)
  const site = add(
    'IFCSITE',
    id('site'),
    '$',
    "'Site'",
    '$',
    '$',
    siteAt,
    '$',
    '$',
    '.ELEMENT.',
    '$',
    '$',
    '$',
    '$',
    '$',
  )
  const buildingAt = add('IFCLOCALPLACEMENT', siteAt, origin)
  const building = add(
    'IFCBUILDING',
    id('building'),
    '$',
    name,
    '$',
    '$',
    buildingAt,
    '$',
    '$',
    '.ELEMENT.',
    '$',
    '$',
    '$',
  )

  function group(key, parent, children) {
    if (children.length)
      add('IFCRELAGGREGATES', id('parts:' + key), '$', '$', '$', parent, list(children))
  }
  group('project', root, [site])
  group('site', site, [building])

  function space(room, key, parent) {
    // Keep the profile close to its local origin. Flipping Y changes the
    // winding, so reverse a screen-clockwise outline for positive extrusion.
    const box = bounds(room.points)
    const location = add('IFCLOCALPLACEMENT', parent, axis(box.x, -box.b, 0))
    const points = [...clockwise(room.points)].reverse().map((p) => point(p.x - box.x, box.b - p.y))
    const loop = add('IFCPOLYLINE', list([...points, points[0]]))
    const profile = add('IFCARBITRARYCLOSEDPROFILEDEF', '.AREA.', '$', loop)
    const solid = add('IFCEXTRUDEDAREASOLID', profile, origin, up, real(room.height))
    const rep = add('IFCSHAPEREPRESENTATION', context, "'Body'", "'SweptSolid'", list([solid]))
    const shape = add('IFCPRODUCTDEFINITIONSHAPE', '$', '$', list([rep]))
    const label = quoted(room.name || 'Room')
    const obj = add(
      'IFCSPACE',
      id(key),
      '$',
      label,
      '$',
      quoted(room.kind || 'other'),
      location,
      shape,
      label,
      '.ELEMENT.',
      '.SPACE.',
      '$',
    )
    const quantity = (type, title, value) =>
      add('IFCQUANTITY' + type, quoted(title), '$', '$', real(value), '$')
    const size = area(room.points)
    const quantities = add(
      'IFCELEMENTQUANTITY',
      id('quantities:' + key),
      '$',
      "'Qto_SpaceBaseQuantities'",
      '$',
      '$',
      list([
        quantity('AREA', 'NetFloorArea', size),
        quantity('LENGTH', 'NetPerimeter', perimeter(room.points)),
        quantity('LENGTH', 'Height', room.height),
        quantity('VOLUME', 'NetVolume', size * room.height),
      ]),
    )
    add('IFCRELDEFINESBYPROPERTIES', id('properties:' + key), '$', '$', '$', list([obj]), quantities)
    return obj
  }
  let elevation = 0
  const levels = project.floors.map((floor, i) => {
    const key = 'floor:' + (floor.id || i)
    const place = add('IFCLOCALPLACEMENT', buildingAt, axis(0, 0, elevation))
    const level = add(
      'IFCBUILDINGSTOREY',
      id(key),
      '$',
      quoted(floor.name || 'Level ' + (i + 1)),
      '$',
      '$',
      place,
      '$',
      '$',
      '.ELEMENT.',
      real(elevation),
    )
    group(
      key,
      level,
      floor.rooms.map((r, j) => space(r, 'space:' + (r.id || key + ':' + j), place)),
    )
    elevation += floor.rooms.length ? Math.max(...floor.rooms.map((r) => r.height)) : 2.7
    return level
  })
  group('building', building, levels)
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Sitefold spatial model'),'2;1');",
    "FILE_NAME('Sitefold.ifc'," +
      quoted(new Date().toISOString().slice(0, 19)) +
      ",(''),(''),'Sitefold','Sitefold','');",
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    ...rows,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\r\n')
}
