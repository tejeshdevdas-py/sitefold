import { memo } from 'react'
const box = (x, y, w, h, r = 3, fill = '#fffefa') => (
  <rect x={x} y={y} width={w} height={h} rx={r} fill={fill} />
)
const circle = (x, y, r, fill = '#fdfcf7') => <circle cx={x} cy={y} r={r} fill={fill} />
function Shape({ type, uncertain }) {
  switch (type) {
    case 'stairs':
      return (
        <g strokeWidth="0.8" stroke="#69837c">
          <title>{uncertain ? 'Stairs · check ascent' : 'Stairs · arrow points up'}</title>
          {box(0, 0, 100, 100, 0, '#f8faf6')}
          {Array.from({ length: 11 }, (_, i) => (
            <path key={i} d={'M' + ((i + 1) * 100) / 12 + ' 0v100'} />
          ))}
          <g fill={uncertain ? '#af5615' : '#05755e'} stroke="none">
            <path d="M10 44H76V26L92 50L76 74V56H10Z" />
            <ellipse cx="10" cy="50" rx="3.5" ry="10" />
          </g>
        </g>
      )
    case 'rug':
      return (
        <>
          {box(0, 0, 100, 100, 3, '#ffffff68')}
          <rect x="4" y="4" width="92" height="92" rx="2" strokeDasharray="2 2" fill="none" />
        </>
      )
    case 'bed':
      return (
        <>
          {box(0, 0, 100, 100, 4, '#e1d7c7')}
          {box(2, 4, 96, 94, 4)}
          {box(7, 8, 40, 22, 5, '#f8f6f1')}
          {box(53, 8, 40, 22, 5, '#f8f6f1')}
          {box(1, 33, 98, 66, 4, '#edf0ef')}
          {box(1, 29, 98, 11, 3, '#fafbf8')}
          <path d="M7 95H93 M8 43H92" fill="none" stroke="#cbcfcf" />
        </>
      )
    case 'sofa':
    case 'chair': {
      const n = type === 'chair' ? 1 : 3,
        arm = n === 1 ? 17 : 8
      return (
        <>
          {box(0, 0, 100, 100, 9, '#e0e2d9')}
          {Array.from({ length: n }, (_, i) => (
            <g key={i}>
              {box(arm + (i * (100 - 2 * arm)) / n, 21, (100 - 2 * arm) / n, 79, 6)}
              {box(arm + (i * (100 - 2 * arm)) / n, 5, (100 - 2 * arm) / n, 27, 6, '#f1f0e9')}
            </g>
          ))}
          {box(0, 10, arm, 87, 5, '#f6f6f0')}
          {box(100 - arm, 10, arm, 87, 5, '#f6f6f0')}
          {n > 1 && <g transform="translate(15 31) rotate(12)">{box(0, 0, 14, 34, 3, '#d7e3d2')}</g>}
        </>
      )
    }
    case 'plant':
      return (
        <>
          {circle(50, 50, 31, '#ebe2d3')}
          {[0, 45, 91, 136, 183, 224, 267, 318].map((a, i) => (
            <g key={i} transform={'rotate(' + a + ' 50 50)'} stroke="#608779">
              <path d="M50 55Q19 27 50 2Q80 28 50 55" fill={i % 2 ? '#a2c39f' : '#79a886'} />
              <path d="M50 50L50 17" />
            </g>
          ))}
          {circle(50, 50, 9, '#588369')}
        </>
      )
    case 'tv':
      return (
        <>
          {box(0, 0, 100, 100, 2, '#efe5d6')}
          {box(39, 28, 22, 42, 4, '#a2a9a8')}
          {box(5, 35, 90, 20, 1, '#455055')}
        </>
      )
    case 'counter':
    case 'wardrobe':
      return (
        <>
          {box(0, 0, 100, 100, 1, type === 'wardrobe' ? '#f7f1e7' : '#fffdf7')}
          <path d="M33 0V100M66 0V100" fill="none" stroke="#aaa79d" />
          <path d="M13 86H21M46 86H54M79 86H87" />
        </>
      )
    case 'dining':
      return (
        <>
          {[15, 58].map((x) => (
            <g key={x}>
              {box(x, 1, 27, 32, 8, '#faf6ee')}
              {box(x, 67, 27, 32, 8, '#faf6ee')}
            </g>
          ))}
          {box(5, 19, 90, 62, 7, '#efddc5')}
          {box(8, 22, 84, 56, 5, '#f7e8d2')}
          <g stroke="none">
            {circle(53, 51, 7, '#a6bd92')}
            {circle(46, 45, 5, '#6d8c6b')}
          </g>
        </>
      )
    case 'table':
      return (
        <>
          {box(0, 0, 100, 100, 24, '#eddbc2')}
          <g transform="rotate(10 35 45)">{box(23, 27, 20, 42, 2)}</g>
          {circle(73, 52, 10, '#ddd1b9')}
        </>
      )
    case 'nightstand':
      return (
        <>
          {box(1, 1, 98, 98, 7, '#eee0cc')}
          {circle(50, 50, 31)}
          {circle(50, 50, 9, '#e5e3d8')}
        </>
      )
    case 'desk':
      return (
        <>
          {box(0, 0, 100, 100, 3, '#f3e5ce')}
          {box(43, 15, 14, 26)}
          {box(26, 21, 48, 9, 1, '#536260')}
          {box(31, 59, 38, 19, 2)}
          {box(73, 58, 8, 19, 4)}
        </>
      )
    case 'stove':
      return (
        <>
          {box(0, 0, 100, 100, 5, '#e5e7e5')}
          {[26, 74].flatMap((x) =>
            [23, 65].map((y) => (
              <g key={x + y}>
                {circle(x, y, 16, '#f8f9f6')}
                {circle(x, y, 9)}
              </g>
            )),
          )}
          <path d="M5 88H95" />
          {[24, 42, 58, 76].map((x) => (
            <circle key={x} cx={x} cy={94} r={2} />
          ))}
        </>
      )
    case 'sink':
      return (
        <>
          {box(0, 0, 100, 100, 6)}
          {box(9, 12, 82, 78, 16, '#ecf2f2')}
          {circle(50, 61, 5)}
          {box(46, 2, 8, 33)}
        </>
      )
    case 'bath':
      return (
        <>
          {box(0, 0, 100, 100, 8)}
          {box(5, 10, 90, 80, 22, '#eff7f9')}
          {circle(18, 50, 4)}
          {box(0, 44, 13, 12)}
        </>
      )
    case 'toilet':
      return (
        <>
          {box(8, 16, 84, 82, 39)}
          {box(19, 31, 62, 56, 30, '#f2f6f5')}
          {box(1, 1, 98, 25, 6)}
          {circle(50, 14, 4)}
        </>
      )
    case 'shower':
      return (
        <>
          {box(0, 0, 100, 100)}
          <path d="M0 0L100 100M100 0L0 100" stroke="#d7dddb" />
          {circle(50, 50, 6)}
        </>
      )
    case 'fridge':
      return (
        <>
          {box(0, 0, 100, 100, 5, '#ebeeed')}
          {box(3, 87, 94, 13)}
          <path d="M50 86V100" />
        </>
      )
  }
}
export const Furniture = memo(function Furniture({ data: a, selected }) {
  return (
    <g transform={'translate(' + a.x + ' ' + a.y + ') rotate(' + a.angle + ')'}>
      <g
        transform={
          'translate(' + -a.w / 2 + ' ' + -a.d / 2 + ') scale(' + a.w / 100 + ' ' + a.d / 100 + ')'
        }
        strokeLinejoin="round"
        stroke={a.type === 'rug' ? '#b0b8ae' : '#828b89'}
        strokeWidth={1.6 / Math.sqrt(a.w * a.d)}
      >
        {a.type !== 'rug' && a.type !== 'plant' && (
          <rect x="1" y="3" width="100" height="100" rx="5" stroke="none" fill="#192b3613" />
        )}
        <Shape type={a.type} uncertain={a.stairUncertain} />
      </g>
      {selected && (
        <rect
          x={-a.w / 2 - 0.05}
          y={-a.d / 2 - 0.05}
          width={a.w + 0.1}
          height={a.d + 0.1}
          rx=".05"
          fill="none"
          stroke="#02836b"
          strokeWidth=".04"
        />
      )}
    </g>
  )
})
