import { Check, ChevronDown, X } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { cx } from './ui'

export interface ComboOption {
  id: number
  name: string
  address?: string
}

/** Pick a site by typing (filters by name or address) or by opening the full list. */
export function SiteCombobox({
  label,
  options,
  value,
  onChange,
  placeholder = 'הקלדה או בחירה מהרשימה',
  emptyLabel,
  error,
  required,
  disabled,
  inline = false,
  className,
}: {
  label: string
  options: ComboOption[]
  value: number | null
  onChange: (id: number | null) => void
  placeholder?: string
  /** Offer a "no site" choice at the top (e.g. "כל האתרים"). */
  emptyLabel?: string
  error?: string
  required?: boolean
  disabled?: boolean
  /** Label beside the input (filter bars) instead of above it. */
  inline?: boolean
  className?: string
}) {
  const id = useId()
  const listId = `${id}-list`
  const wrapper = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const selected = options.find((o) => o.id === value) ?? null
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.name.toLowerCase().includes(q) || o.address?.toLowerCase().includes(q))
  }, [options, query])
  // The "no site" row is index 0 when offered
  const rows: (ComboOption | null)[] = emptyLabel ? [null, ...filtered] : filtered

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  useEffect(() => {
    if (open) document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open, id])

  const openList = () => {
    if (disabled) return
    setQuery('')
    setActive(Math.max(0, rows.findIndex((r) => (r?.id ?? null) === value)))
    setOpen(true)
  }

  const choose = (option: ComboOption | null) => {
    onChange(option?.id ?? null)
    setOpen(false)
    setQuery('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) openList()
      else setActive((i) => Math.min(rows.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      if (open && rows[active] !== undefined) {
        e.preventDefault()
        choose(rows[active])
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
      setQuery('')
    }
  }

  const shown = open ? query : (selected?.name ?? '')

  return (
    <div ref={wrapper} className={cx(inline ? 'flex min-w-0 items-center gap-2' : 'space-y-1.5', className)}>
      <label htmlFor={id} className={inline ? 'shrink-0 text-sm text-muted' : 'block text-sm font-semibold text-ink'}>
        {label}
        {required && <span className="text-red-600"> *</span>}
      </label>
      <div className="relative min-w-0 flex-1">
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
          aria-invalid={!!error}
          autoComplete="off"
          disabled={disabled}
          value={shown}
          placeholder={selected ? selected.name : (emptyLabel ?? placeholder)}
          onFocus={openList}
          onClick={() => !open && openList()}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
          className={cx(
            'block w-full rounded-lg border bg-field pe-16 ps-3 text-[16px] text-ink outline-none transition placeholder:text-gray-400',
            'focus:border-accent focus:ring-2 focus:ring-accent/20 disabled:bg-gray-100',
            inline ? 'h-10' : 'h-11',
            error ? 'border-red-400' : 'border-line',
          )}
        />
        <div className="absolute inset-y-0 end-1 flex items-center">
          {value !== null && !disabled && !required && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="ניקוי הבחירה"
              onClick={() => choose(null)}
              className="rounded p-1.5 text-muted hover:text-ink"
            >
              <X className="size-4" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label="פתיחת הרשימה"
            disabled={disabled}
            onClick={() => {
              if (open) setOpen(false)
              else {
                openList()
                input.current?.focus()
              }
            }}
            className="rounded p-1.5 text-muted hover:text-ink"
          >
            <ChevronDown className={cx('size-4 transition', open && 'rotate-180')} />
          </button>
        </div>
        {open && (
          <ul
            id={listId}
            role="listbox"
            className="absolute z-40 mt-1 max-h-72 w-full min-w-56 overflow-y-auto rounded-lg border border-line bg-card py-1 shadow-lg"
          >
            {rows.length === 0 && <li className="px-3 py-2 text-sm text-muted">לא נמצאו אתרים</li>}
            {rows.map((option, i) => {
              const isSelected = (option?.id ?? null) === value
              return (
                <li
                  key={option?.id ?? 'none'}
                  id={`${id}-opt-${i}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(option)}
                  onMouseEnter={() => setActive(i)}
                  className={cx('flex cursor-pointer items-center gap-2 px-3 py-2 text-sm', i === active && 'bg-chip')}
                >
                  <Check className={cx('size-4 shrink-0 text-accent', !isSelected && 'invisible')} aria-hidden />
                  {option ? (
                    <span className="min-w-0">
                      <span className="block font-semibold">{option.name}</span>
                      {option.address && <span className="block truncate text-xs text-muted">{option.address}</span>}
                    </span>
                  ) : (
                    <span className="text-muted">{emptyLabel}</span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {error && !inline && <p className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
