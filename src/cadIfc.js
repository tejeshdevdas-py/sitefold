import { area, bounds, clockwise, perimeter } from './geometry.js'
import { HALF_WALL, INFILL_HALF, physicalBuilding, wallProfile } from './bimModel.js'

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

  function body(item, kind) {
    const rep = add('IFCSHAPEREPRESENTATION', context, "'Body'", quoted(kind), list([item]))
    return add('IFCPRODUCTDEFINITIONSHAPE', '$', '$', list([rep]))
  }

  function brep(profile, delta) {
    // Orient the profile in the extrusion direction. The start face uses
    // the opposite winding so every edge has two oppositely directed uses.
    let dot = 0
    const first = profile[0]
    for (let i = 1; i < profile.length - 1; i++) {
      const [x, y, z] = profile[i].map((n, j) => n - first[j])
      const [u, v, w] = profile[i + 1].map((n, j) => n - first[j])
      dot += (y * w - z * v) * delta[0] + (z * u - x * w) * delta[1] + (x * v - y * u) * delta[2]
    }
    const ring = dot > 0 ? profile : [...profile].reverse()
    const lower = ring.map((p) => point(...p))
    const upper = ring.map((p) => point(...p.map((n, j) => n + delta[j])))
    function face(refs) {
      const loop = add('IFCPOLYLOOP', list(refs))
      const boundary = add('IFCFACEOUTERBOUND', loop, '.T.')
      return add('IFCFACE', list([boundary]))
    }
    const faces = [face([...lower].reverse()), face(upper)]
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length
      faces.push(face([lower[i], lower[j], upper[j], upper[i]]))
    }
    return body(add('IFCFACETEDBREP', add('IFCCLOSEDSHELL', list(faces))), 'Brep')
  }

  function prism(points, bottom, top) {
    return brep(
      points.map((p) => [p.x, -p.y, bottom]),
      [0, 0, top - bottom],
    )
  }

  const placeAt = (parent) => add('IFCLOCALPLACEMENT', parent, origin)
  const assumptions = {
    IFCWALL: 'Assumed thickness 0.120 m. Inferred from room boundaries.',
    IFCSLAB: 'Assumed thickness 0.135 m. Inferred from the room footprint.',
    IFCSTAIRFLIGHT: 'Assumed straight flight and generated treads between paired stair markers.',
    IFCWINDOW: 'Assumed sill, height and frame depth. Width and position follow the plan.',
    IFCDOOR: 'Assumed height and panel depth. Width and position follow the plan.',
    IFCOPENINGELEMENT: 'Inferred opening volume with clearance for the host subtraction.',
  }
  const sources = new Map()
  function element(entity, key, label, placement, shape, ...attributes) {
    const note = assumptions[entity] ?? 'Simplified fixture with assumed height and profile.'
    const ref = add(
      entity,
      id(key),
      '$',
      quoted(label),
      quoted(note),
      '$',
      placement,
      shape,
      '$',
      ...attributes,
    )
    if (!sources.has(entity)) sources.set(entity, { note, refs: [] })
    sources.get(entity).refs.push(ref)
    return ref
  }

  function voidElement(key, label, host, hostPlace, geometry) {
    const placement = placeAt(hostPlace)
    const opening = element('IFCOPENINGELEMENT', key, label, placement, geometry, '.OPENING.')
    add('IFCRELVOIDSELEMENT', id('void:' + key), '$', '$', '$', host, opening)
    return { opening, placement }
  }

  function products({ walls, slabs, fixtures, stairs }, key, parent, level) {
    const contained = []
    for (const w of walls) {
      const wallKey = key + ':wall:' + w.key
      const [edge, , , across] = wallProfile(w)
      const n = w.line.normal
      const d = [across.x - edge.x, edge.y - across.y, 0]
      const profile = []
      function vertex(s, h) {
        const p = w.line.at(s)
        const v = [p.x - n.x * HALF_WALL, -(p.y - n.y * HALF_WALL), h]
        if (!profile.at(-1)?.every((x, i) => x === v[i])) profile.push(v)
      }
      vertex(w.start, 0)
      vertex(w.end, 0)
      for (const span of [...w.spans].reverse()) {
        vertex(span.end, span.height)
        vertex(span.start, span.height)
      }
      const at = placeAt(parent)
      const host = element('IFCWALL', wallKey, 'Wall', at, brep(profile, d), '.NOTDEFINED.')
      contained.push(host)
      for (const o of w.openings) {
        const openingKey = key + ':opening:' + o.key
        const label = o.type === 'window' ? 'Window' : o.type === 'door' ? 'Door' : 'Passage'
        const cut = prism(wallProfile(w, o.start, o.end, HALF_WALL + 0.003), o.bottom || -0.002, o.top)
        const { opening, placement } = voidElement(openingKey, label + ' opening', host, at, cut)
        if (o.type === 'passage') continue
        const entity = o.type === 'window' ? 'IFCWINDOW' : 'IFCDOOR'
        const infill = prism(wallProfile(w, o.start, o.end, INFILL_HALF[o.type]), o.bottom, o.top)
        const fill = element(
          entity,
          key + ':fill:' + o.key,
          label,
          placeAt(placement),
          infill,
          real(o.top - o.bottom),
          real(o.end - o.start),
          '.' + label.toUpperCase() + '.',
          '.NOTDEFINED.',
          '$',
        )
        add('IFCRELFILLSELEMENT', id('fills:' + openingKey), '$', '$', '$', opening, fill)
        contained.push(fill)
      }
    }
    for (const s of slabs) {
      const slabKey = key + ':slab:' + s.key
      const at = placeAt(parent)
      const slab = element(
        'IFCSLAB',
        slabKey,
        s.name || 'Floor slab',
        at,
        prism(s.points, s.bottom, s.top),
        '.FLOOR.',
      )
      contained.push(slab)
      for (const hole of s.holes)
        voidElement(
          key + ':stair-opening:' + hole.key,
          'Stair opening',
          slab,
          at,
          prism(hole.points, s.bottom - 0.002, s.top + 0.002),
        )
    }
    for (const f of fixtures) {
      contained.push(
        element(
          f.entity,
          key + ':fixture:' + f.key,
          f.name,
          placeAt(parent),
          prism(f.points, f.bottom, f.top),
          '.' + f.type + '.',
        ),
      )
    }
    for (const stair of stairs) {
      const { a, b, far, profile, n, rise, run } = stair
      const dx = (b.x - a.x) / (n * run)
      const dy = (b.y - a.y) / (n * run)
      const shape = brep(
        profile.map(({ x, z }) => [a.x + dx * x, -(a.y + dy * x), z]),
        [far.x - a.x, a.y - far.y, 0],
      )
      contained.push(
        element(
          'IFCSTAIRFLIGHT',
          key + ':stair:' + stair.key,
          'Stair flight',
          placeAt(parent),
          shape,
          String(n),
          String(n),
          real(rise),
          real(run),
          '.STRAIGHT.',
        ),
      )
    }
    if (contained.length)
      add(
        'IFCRELCONTAINEDINSPATIALSTRUCTURE',
        id('containment:' + key),
        '$',
        '$',
        '$',
        list(contained),
        level,
      )
  }

  function space(room, key, parent) {
    // Keep the profile close to its local origin. Flipping Y changes the
    // winding, so reverse a screen-clockwise outline for positive extrusion.
    const box = bounds(room.points)
    const location = add('IFCLOCALPLACEMENT', parent, axis(box.x, -box.b, 0))
    const points = [...clockwise(room.points)].reverse().map((p) => point(p.x - box.x, box.b - p.y))
    const loop = add('IFCPOLYLINE', list([...points, points[0]]))
    const profile = add('IFCARBITRARYCLOSEDPROFILEDEF', '.AREA.', '$', loop)
    const solid = add('IFCEXTRUDEDAREASOLID', profile, origin, up, real(room.height))
    const shape = body(solid, 'SweptSolid')
    const label = quoted(room.name || 'Room')
    const obj = add(
      'IFCSPACE',
      id(key),
      '$',
      label,
      room.camera
        ? quoted(
            'Experimental camera dimensions. Verify on site. Original scale from ' +
              (room.camera.scaleMarker
                ? 'printed marker'
                : room.camera.scaled
                  ? 'reference wall'
                  : 'camera motion') +
              '.',
          )
        : '$',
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
  const levels = physicalBuilding(project.floors).levels.map((model, i) => {
    const { floor, elevation } = model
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
    products(model, key, place, level)
    return level
  })
  group('building', building, levels)
  for (const [type, { note, refs }] of sources) {
    const property = add(
      'IFCPROPERTYSINGLEVALUE',
      "'ModelAssumptions'",
      '$',
      'IFCTEXT(' + quoted(note) + ')',
      '$',
    )
    const group = add(
      'IFCPROPERTYSET',
      id('assumptions:' + type),
      '$',
      "'Sitefold_Assumptions'",
      '$',
      list([property]),
    )
    add('IFCRELDEFINESBYPROPERTIES', id('inferred:' + type), '$', '$', '$', list(refs), group)
  }
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('Sitefold building model'),'2;1');",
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
