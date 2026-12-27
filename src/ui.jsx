import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { factor } from './geometry.js'

export function Icon({ title, icon: I, active, className = '', size = 18, ...props }) {
  return (
    <button
      type="button"
      className={'sf-icon ' + (active ? 'active ' : '') + className}
      title={title}
      aria-label={title}
      {...props}
    >
      <I size={size} />
    </button>
  )
}
export function Modal({ title, children, close, wide = false }) {
  const ref = useRef()
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={'sf-modal ' + (wide ? 'wide' : '')}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <Icon icon={X} title="Close" onClick={close} />
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Field({ label, value, onChange, unit, min = 0.1, max = 200, ...props }) {
  const f = unit ? factor(unit) : 1
  const fmt = (v) => (unit ? String(+(v * f).toFixed(3)) : v)
  const [v, set] = useState(fmt(value))
  useEffect(() => set(fmt(value)), [value, unit])
  const submit = () => {
    if (String(v) === String(fmt(value))) return
    const next = unit ? Number(v) / f : String(v).trim()
    if (unit ? Number.isFinite(next) && next >= min && next <= max : next.length) onChange(next)
    set(fmt(value))
  }
  return (
    <label className="sf-field">
      {label}
      <span>
        <input
          aria-label={label}
          value={v}
          maxLength="60"
          inputMode={unit ? 'decimal' : undefined}
          onChange={(e) => set(e.target.value)}
          onBlur={submit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.target.blur()
            if (e.key === 'Escape') set(fmt(value))
          }}
          {...props}
        />
        {unit && <em>{unit === 'deg' ? '°' : unit}</em>}
      </span>
    </label>
  )
}
export function Menu({ children, close, className = '' }) {
  const ref = useRef()
  useEffect(() => {
    const outside = (e) => {
      if (!ref.current?.parentElement.contains(e.target)) close()
    }
    const keys = (e) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', keys)
    }
  }, [close])
  return (
    <div ref={ref} className={'sf-menu ' + className}>
      {children}
    </div>
  )
}
export function Choice({
  icon: I,
  children,
  onClick,
  active = false,
  danger = false,
  disabled = false,
}) {
  return (
    <button
      type="button"
      className={'sf-choice ' + (active ? 'active ' : '') + (danger ? 'danger' : '')}
      onClick={onClick}
      disabled={disabled}
    >
      {I && <I size={17} />}
      {children}
    </button>
  )
}
