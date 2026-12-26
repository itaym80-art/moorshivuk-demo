import { ChevronDown } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ComboOption } from './SiteCombobox'
import { cx } from './ui'

/**
 * A search box that also opens the list of sites: typing filters (the text is the search),
 * tapping the box or the arrow shows every site, and picking one calls onPick.
 */
export function SiteSearchBox({
  value,
  onChange,
  options,
  onPick,
  placeholder,
}: {
  value: string
  onChange: (text: string) => void
  options: ComboOption[]
  onPick: (option: ComboOption) => void
  placeholder: string
}) {
  const id = useId()
  const listId = `${id}-list`
  const wrapper = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  const rows = useMemo(() => {
    const q = value.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.name.toLowerCase().includes(q) || o.address?.toLowerCase().includes(q))
  }, [options, value])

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

  const show = () => {
    setActive(0)
    setOpen(true)
  }

  const pick = (option: ComboOption) => {
    onPick(option)
    setOpen(false)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (!open) show()
      else setActive((i) => Math.min(rows.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      if (open && rows[active]) {
        e.preventDefault()
        pick(rows[active])
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={wrapper} className="relative">
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label={placeholder}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && rows.length ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onClick={() => !open && show()}
        onChange={(e) => {
          onChange(e.target.value)
          setActive(0)
          setOpen(true)
        }}
        onKeyDown={onKeyDown}
        className="block h-10 w-full rounded-lg border border-line bg-field pe-10 ps-3 text-[16px] text-ink outline-none transition placeholder:text-gray-400 focus:border-accent focus:ring-2 focus:ring-accent/20"
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="פתיחת רשימת האתרים"
        onClick={() => {
          if (open) setOpen(false)
          else {
            show()
            input.current?.focus()
          }
        }}
        className="absolute inset-y-0 end-1 my-auto h-8 rounded p-1.5 text-muted hover:text-ink"
      >
        <ChevronDown className={cx('size-4 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-40 mt-1 max-h-72 w-full min-w-56 overflow-y-auto rounded-lg border border-line bg-card py-1 shadow-lg"
        >
          {rows.length === 0 && <li className="px-3 py-2 text-sm text-muted">לא נמצאו אתרים</li>}
          {rows.map((option, i) => (
            <li
              key={option.id}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(option)}
              onMouseEnter={() => setActive(i)}
              className={cx('cursor-pointer px-3 py-2 text-sm', i === active && 'bg-chip')}
            >
              <span className="block font-semibold">{option.name}</span>
              {option.address && <span className="block truncate text-xs text-muted">{option.address}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
