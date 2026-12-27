import { memo } from 'react'
import { ChevronDown } from 'lucide-react'
import { estimateDelta } from './estimateDelta.js'
import './estimateDelta.css'

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format
const unit = (u, q) => (u === 'box' && q !== 1 ? 'boxes' : u)

export default memo(function EstimateDelta({ project, floor }) {
  const result = estimateDelta(project, floor)
  if (!result) return null
  const { currency, missing, lines, total, tax } = result
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency }).format
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n))

  return (
    <details className="sf-estimate-delta" data-missing={!!missing.length}>
      <summary>
        <span>Project estimate</span>
        <strong>{missing.length ? 'Check scope' : signed(total)}</strong>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div>
        {missing.length ? (
          <>
            <p>Totals are hidden because these items refer to a room or floor missing from a layout.</p>
            {missing.map((line) => (
              <div key={line.id}>
                <strong>{line.title}</strong>
                <small>
                  {line.scopeName} · Missing from {line.layout}
                </small>
              </div>
            ))}
          </>
        ) : (
          <>
            <p>Both layouts use current rates and include tax. Only this floor changes.</p>
            <div className="sf-ed-pair">
              <span>Before</span>
              <strong>{money(result.before)}</strong>
              <span>Now</span>
              <strong>{money(result.now)}</strong>
            </div>
            {lines.length ? (
              <>
                {lines.map((line) => (
                  <div className="sf-ed-pair" key={line.id}>
                    <span>{line.title}</span>
                    <strong>{signed(line.delta)}</strong>
                    <small>
                      {line.scopeName} · {number(line.before)} → {number(line.now)}{' '}
                      {unit(line.unit, line.now)}
                    </small>
                  </div>
                ))}
                <div className="sf-ed-pair">
                  <span>Tax change</span>
                  <strong>{signed(tax)}</strong>
                </div>
              </>
            ) : (
              <p>Billed quantities are unchanged.</p>
            )}
          </>
        )}
      </div>
    </details>
  )
})
