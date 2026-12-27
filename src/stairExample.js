import { item, newFloor, newProject, room } from './model.js'
import { rect, uid } from './geometry.js'
import { transformFloor } from './stairAlignment.js'

// A return stair with two distinct runs. Each survey was drawn in a different
// frame, and the landing occurs on both sides of the middle level.
export function stairExample() {
  const opening = (type, edge, t, width) => ({ id: uid(), type, edge, t, width, flip: false })
  const win = (edge, t = 0.5, width = 2.3) => opening('window', edge, t, width)
  const door = (edge, t = 0.5, width = 0.94) => opening('door', edge, t, width)
  const stair = (n, stairRole) => ({
    ...item('stairs', n ? 6.24 : 4.96, 4, n ? 90 : 270, 3.6, 1.04),
    stairRole,
  })
  function level(index, name, height, rooms) {
    const hall = {
      ...room('hall', rect(4.2, 0, 2.8, 8), index ? 'Landing' : 'Entry hall'),
      label: { x: 5.6, y: 1.55 },
      finish: 'oak',
      openings: [win(0, 0.5, 1.52), index ? win(2, 0.5, 1.52) : door(2, 0.5, 1.18)],
      items:
        index === 0
          ? [stair(0, 'up')]
          : index === 1
            ? [stair(0, 'down'), stair(1, 'up')]
            : [stair(1, 'down')],
    }
    const spaces = rooms.map(([kind, title, finish, items], i) => {
      const right = i > 1,
        front = i % 2
      const x = right ? 7 : 0,
        y = front ? 4 : 0,
        w = right ? 3.8 : 4.2
      return {
        ...room(kind, rect(x, y, w, 4), title),
        finish,
        openings: [
          win(front ? 2 : 0),
          win(right ? 1 : 3, 0.5, 1.55),
          door(right ? 3 : 1, right === !!front ? 0.25 : 0.75),
        ],
        items: items.map(([type, a, b, angle, width, depth]) =>
          item(type, x + a, y + b, angle, width, depth),
        ),
      }
    })
    return newFloor(
      name,
      [...spaces, hall].map((r) => ({ ...r, height })),
    )
  }
  const lounge = [
    ['rug', 1.8, 2, 90, 3, 2],
    ['sofa', 0.75, 2, 270],
    ['table', 1.85, 2, 90],
    ['plant', 0.5, 0.5],
    ['tv', 3.76, 2.5, 90, 1.7, 0.4],
  ]
  const guest = [
    ['bed', 1.9, 1.35],
    ['nightstand', 0.65, 0.55],
    ['nightstand', 3.15, 0.55],
    ['plant', 0.52, 3.45],
  ]
  const study = [
    ['desk', 1.9, 0.61],
    ['chair', 1.9, 1.4, 180],
    ['plant', 3.33, 0.5],
    ['wardrobe', 0.42, 2, 90, 1.95, 0.49],
  ]
  const bath = [
    ['bath', 2.55, 3.43],
    ['sink', 0.55, 2.55, 90],
    ['toilet', 3.25, 0.62],
    ['shower', 0.7, 0.72],
  ]
  const ground = level(0, 'Ground floor', 3, [
    ['living', 'Living room', 'oak', lounge],
    [
      'kitchen',
      'Kitchen',
      'stone',
      [
        ['counter', 0.58, 2, 90, 3, 0.68],
        ['counter', 2.2, 3.31, 0, 2.42, 0.65],
        ['fridge', 1.5, 0.54],
        ['table', 2.33, 1.96, 0, 1.65, 0.7],
      ],
    ],
    ['office', 'Study', 'ash', study],
    [
      'dining',
      'Dining room',
      'oak',
      [
        ['dining', 1.94, 1.92, 90],
        ['plant', 3.3, 3.55],
      ],
    ],
  ])
  const middle = level(1, 'First floor', 2.8, [
    ['bedroom', 'Main bedroom', 'linen', guest],
    ['living', 'Library', 'ash', lounge],
    ['bathroom', 'Bathroom', 'slate', bath],
    ['bedroom', 'Guest room', 'linen', guest],
  ])
  const upper = level(2, 'Second floor', 2.7, [
    ['office', 'Studio', 'oak', study],
    ['bedroom', 'Bedroom', 'linen', guest],
    [
      'office',
      'Workshop',
      'stone',
      [
        ['desk', 1.92, 2.15, 0, 2.35, 0.96],
        ['chair', 1.92, 2.95, 180],
        ['wardrobe', 3.42, 2.5, 90, 2, 0.48],
      ],
    ],
    ['bathroom', 'Bathroom', 'slate', bath],
  ])
  return {
    ...newProject('Juniper House'),
    floors: [
      ground,
      transformFloor(middle, { turn: 37, dx: 13.6, dy: -4.7 }),
      transformFloor(upper, { turn: -112, dx: -5.2, dy: 15.3 }),
    ],
  }
}
