import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { ArrowDownToLine, ChevronDown, Copy, X } from 'lucide-preact'
import { addDraft, copy } from './store'

export function IconButton({
  label,
  children,
  onClick,
  disabled = false,
  active = false,
  extra = '',
}: {
  label: string
  children: ComponentChildren
  onClick: () => void
  disabled?: boolean
  active?: boolean
  extra?: string
}) {
  return (
    <button
      type="button"
      class={'icon-btn ' + extra + (active ? ' selected' : '')}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}
export function Switch({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string
  value: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      class="switch"
      aria-label={label}
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
    >
      <span />
    </button>
  )
}
export function Options({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string
  value: string
  options: [string, string][]
  onChange: (value: string) => void
  disabled?: boolean
}) {
  return (
    <label class="select">
      <select
        aria-label={label}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
      >
        {options.map(([key, name]) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </label>
  )
}
export function OutputActions({ text }: { text: string }) {
  return (
    <div class="actions">
      <button type="button" class="btn" onClick={() => copy(text)}>
        <Copy />
        Copy
      </button>
      <button type="button" class="btn" onClick={() => addDraft(text)}>
        <ArrowDownToLine />
        Add to draft
      </button>
    </div>
  )
}
export function Elapsed({ start }: { start: number }) {
  const [at, setAt] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setAt(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [start])
  return <span class="mono">{Math.max(0, Math.floor((at - start) / 1000))}s</span>
}
export function Dialog({
  title,
  onClose,
  children,
  extra = '',
}: {
  title: string
  onClose: () => void
  children: ComponentChildren
  extra?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const focusable = el.querySelector<HTMLElement>('[data-first]')
    focusable?.focus()
    if (focusable instanceof HTMLInputElement) focusable.select()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      class={extra}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div class="dialog-body">
        <div class="dialog-title">
          <h2>{title}</h2>
          <IconButton label="Close dialog" onClick={onClose}>
            <X />
          </IconButton>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function wordCount(n: number, unit: string) {
  return n.toLocaleString() + ' ' + unit + (n === 1 ? '' : 's')
}
export function num(n: number | null) {
  return n == null ? '—' : n.toLocaleString()
}
export function percent(n: number | null) {
  return n == null ? '—' : Number(n.toFixed(1)) + '%'
}
export function duration(ms: number) {
  return ms < 1000 ? Math.ceil(ms) + ' ms' : (ms / 1000).toFixed(1) + 's'
}
