import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Settings2, X } from 'lucide-react'
import { useId, useState } from 'react'
import { api, errorMessage } from '../lib/api'
import type { FaultPart } from '../lib/types'
import { useFeedback } from './feedback'
import { Button, cx } from './ui'

export const useFaultParts = () => useQuery({ queryKey: ['fault-parts'], queryFn: () => api.get<FaultPart[]>('/fault-parts') })

/**
 * Marks what the fault is in (device, transformer, bottle, ...). The options are a list the
 * staff manage here: add a new one, or remove one (past faults keep showing it).
 */
export function FaultPartPicker({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const id = useId()
  const parts = useFaultParts()
  const queryClient = useQueryClient()
  const { confirm, alert } = useFeedback()
  const [managing, setManaging] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])

  const add = async () => {
    if (!name.trim()) return setError('יש להקליד שם לאפשרות החדשה.')
    // Already on the list: just mark it
    const existing = parts.data?.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())
    if (existing) {
      if (!value.includes(existing.id)) onChange([...value, existing.id])
      setName('')
      setError(null)
      return
    }
    // Cleared at once, so the next name can be typed while this one is saved
    const submitted = name.trim()
    setName('')
    setError(null)
    try {
      const created = await api.post<FaultPart>('/fault-parts', { name: submitted })
      await queryClient.invalidateQueries({ queryKey: ['fault-parts'] })
      if (!value.includes(created.id)) onChange([...value, created.id])
    } catch (e) {
      setName((typed) => typed || submitted) // give it back to fix, unless something new was typed
      setError(errorMessage(e))
    }
  }

  const remove = async (part: FaultPart) => {
    const ok = await confirm({
      title: 'הסרה מהרשימה',
      message: `האם להסיר את "${part.name}" מרשימת האפשרויות?\nתקלות שכבר דווחו איתה ימשיכו להציג אותה.`,
      tone: 'warning',
      confirmLabel: 'הסרה',
    })
    if (!ok) return
    try {
      await api.delete(`/fault-parts/${part.id}`)
      onChange(value.filter((x) => x !== part.id))
      await queryClient.invalidateQueries({ queryKey: ['fault-parts'] })
    } catch (e) {
      await alert({ title: 'שגיאה', message: errorMessage(e), tone: 'error' })
    }
  }

  const list = parts.data ?? []
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span id={`${id}-label`} className="text-sm font-semibold text-ink">
          במה התקלה
        </span>
        <button
          type="button"
          onClick={() => (setManaging((m) => !m), setError(null))}
          className="flex items-center gap-1 text-sm font-semibold text-accent hover:underline"
        >
          <Settings2 className="size-4" aria-hidden />
          {managing ? 'סיום עריכת הרשימה' : 'עריכת הרשימה'}
        </button>
      </div>
      {parts.isError && <p className="text-sm text-muted">לא ניתן לטעון את הרשימה כרגע.</p>}
      {parts.isSuccess && list.length === 0 && <p className="text-sm text-muted">אין עדיין אפשרויות ברשימה.</p>}
      <div className="flex flex-wrap gap-2">
        {list.map((part) => {
          const on = value.includes(part.id)
          return managing ? (
            <span key={part.id} className="flex items-center gap-1 rounded-full border border-line bg-card py-1 pe-1 ps-3 text-sm">
              {part.name}
              <button
                type="button"
                aria-label={`הסרת ${part.name} מהרשימה`}
                onClick={() => void remove(part)}
                className="rounded-full p-1 text-muted hover:bg-red-50 hover:text-red-700"
              >
                <X className="size-3.5" />
              </button>
            </span>
          ) : (
            <button
              key={part.id}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(part.id)}
              className={cx(
                'flex min-h-9 items-center gap-1 rounded-full border px-3 py-1 text-sm transition',
                on ? 'border-accent bg-chip font-semibold text-ink' : 'border-line bg-card text-ink hover:border-accent',
              )}
            >
              {on && <Check className="size-3.5 text-accent" aria-hidden />}
              {part.name}
            </button>
          )
        })}
      </div>
      {managing && (
        <div className="flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void add()
              }
            }}
            placeholder="אפשרות חדשה, למשל: משאבה"
            aria-label="שם האפשרות החדשה"
            className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-field px-3 text-[16px]"
            maxLength={50}
          />
          <Button size="sm" onClick={() => void add()}>
            הוספה
          </Button>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
