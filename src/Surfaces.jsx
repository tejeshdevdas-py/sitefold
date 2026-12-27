import { memo } from 'react'
import { Check } from 'lucide-react'
import { finishes, roomFinish } from './finishes.js'

function Texture({ surface, id }) {
  const { style, color, line } = surface
  if (style === 'tile')
    return (
      <pattern id={id} width=".6" height=".6" patternUnits="userSpaceOnUse">
        <rect width=".6" height=".6" fill={color} />
        <path d="M.6 0H0V.6" stroke={line} strokeOpacity=".47" strokeWidth=".018" fill="none" />
        <path
          d="M.595 .005V.595H.005"
          fill="none"
          stroke="#fff"
          strokeOpacity=".7"
          strokeWidth=".012"
        />
      </pattern>
    )
  if (style === 'carpet')
    return (
      <pattern id={id} width=".1" height=".1" patternUnits="userSpaceOnUse">
        <rect width=".1" height=".1" fill={color} />
        <path d="M0 .025H.1M.025 0V.1" opacity=".12" stroke={line} strokeWidth=".011" />
        <path d="M0 .075H.1M.075 0V.1" stroke="white" opacity=".30" strokeWidth=".011" />
      </pattern>
    )
  return (
    <pattern id={id} width="2.16" height="1.44" patternUnits="userSpaceOnUse">
      <rect width="2.16" height="1.44" fill={color} />
      {[0.43, 1.56, 1.04, 0.21, 1.86, 0.89].map((x, i) => (
        <g key={i} transform={'translate(0 ' + i * 0.24 + ')'}>
          <rect
            width="2.16"
            height=".24"
            fill={i % 2 ? '#864b15' : '#fff'}
            opacity={i % 2 ? '.035' : '.09'}
          />
          <path
            d={'M0 0H2.16M' + x + ' 0V.24'}
            stroke={line}
            strokeOpacity=".42"
            strokeWidth=".009"
            fill="none"
          />
          <path d="M0 .018H2.16" stroke="white" strokeOpacity=".66" strokeWidth=".009" />
          <path
            d="M.05 .14Q.38 .12 .74 .14T1.54 .14M.63 .08Q1.03 .074 1.2 .08T2.1 .08"
            fill="none"
            stroke={line}
            strokeWidth=".006"
            opacity=".2"
          />
        </g>
      ))}
    </pattern>
  )
}

export const SurfaceDefs = memo(function SurfaceDefs({ prefix }) {
  return (
    <defs>
      {Object.entries(finishes).map(([key, s]) => (
        <Texture key={key} surface={s} id={prefix + key} />
      ))}
    </defs>
  )
})

export function FinishPicker({ room, change }) {
  const active = roomFinish(room)
  return (
    <div className="sf-finishes">
      <div>
        <strong>Floor finish</strong>
        {room.finish ? (
          <button type="button" onClick={() => change({ finish: undefined })}>
            Use default
          </button>
        ) : (
          <span>Automatic</span>
        )}
      </div>
      <div role="group" aria-label="Floor finish">
        {Object.entries(finishes).map(([key, { style, name, color, line }]) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === active}
            onClick={() => change({ finish: key })}
          >
            <i className={'sf-swatch ' + style} style={{ '--base': color, '--seam': line }}>
              {key === active && <Check size={14} />}
            </i>
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}
