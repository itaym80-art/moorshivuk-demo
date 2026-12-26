import { useScents } from '../lib/queries'
import { SelectInput, TextInput } from './ui'

const OTHER = '__other'

export interface ScentChoice {
  id: number | null
  /** "אחר": the name typed in (null when a scent from the list is chosen) */
  other: string | null
}

/**
 * Scent picker: one from the list, or "אחר" with the name typed in. A typed name that is not a
 * scent yet is added to the scents when the form is saved (the server does it).
 */
export function ScentSelect({
  label = 'ריח',
  value,
  onChange,
  placeholder,
  required,
  error,
}: {
  label?: string
  value: ScentChoice
  onChange: (value: ScentChoice) => void
  placeholder?: string
  required?: boolean
  error?: string
}) {
  const scents = useScents()
  return (
    <div className="space-y-2">
      <SelectInput
        label={label}
        required={required}
        value={value.other !== null ? OTHER : (value.id ?? '')}
        onChange={(e) => {
          const v = e.target.value
          onChange(v === OTHER ? { id: null, other: '' } : { id: v ? Number(v) : null, other: null })
        }}
        options={[...(scents.data ?? []).map((s) => ({ value: s.id, label: s.name })), { value: OTHER, label: 'אחר (הקלדה חופשית)' }]}
        placeholder={placeholder}
        error={value.other === null ? error : undefined}
      />
      {value.other !== null && (
        <TextInput
          label="שם הריח"
          required
          value={value.other}
          onChange={(e) => onChange({ id: null, other: e.target.value })}
          error={error}
          hint="ריח שאינו ברשימה יתווסף אליה עם השמירה"
          maxLength={50}
        />
      )}
    </div>
  )
}

/** The scent part of a request body: the chosen id, or the typed name under scent_other. */
export const scentPayload = (v: ScentChoice) =>
  v.other !== null ? { scent_id: null, scent_other: v.other.trim() } : { scent_id: v.id, scent_other: null }
