import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { type ComboOption, SiteCombobox } from './SiteCombobox'

const SITES: ComboOption[] = [
  { id: 1, name: 'קניון הפארק', address: 'רחוב הברזל 1, תל אביב' },
  { id: 2, name: 'מגדל ארז', address: 'יגאל ארז 94, תל אביב' },
  { id: 3, name: 'בית ספר רמות', address: 'רחוב הדקל 3, חולון' },
]

function Harness({ emptyLabel, onChange }: { emptyLabel?: string; onChange?: (id: number | null) => void }) {
  const [value, setValue] = useState<number | null>(null)
  return (
    <SiteCombobox
      label="אתר"
      options={SITES}
      value={value}
      emptyLabel={emptyLabel}
      onChange={(id) => {
        setValue(id)
        onChange?.(id)
      }}
    />
  )
}

const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent)

describe('SiteCombobox', () => {
  it('opens the full list in the given (geographic) order on focus', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('combobox', { name: 'אתר' }))
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true')
    expect(optionNames().map((t) => t?.split('רחוב')[0].split('יגאל')[0])).toEqual(['קניון הפארק', 'מגדל ארז', 'בית ספר רמות'])
  })

  it('filters by name or address as you type', async () => {
    render(<Harness />)
    const box = screen.getByRole('combobox', { name: 'אתר' })
    await userEvent.type(box, 'מגדל')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    await userEvent.clear(box)
    await userEvent.type(box, 'חולון')
    expect(screen.getByRole('option')).toHaveTextContent('בית ספר רמות')
    await userEvent.clear(box)
    await userEvent.type(box, 'אין כזה')
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('לא נמצאו אתרים')).toBeInTheDocument()
  })

  it('chooses with the mouse and shows the chosen name', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.click(screen.getByRole('combobox', { name: 'אתר' }))
    await userEvent.click(screen.getByRole('option', { name: /מגדל ארז/ }))
    expect(onChange).toHaveBeenCalledWith(2)
    expect(screen.getByRole('combobox')).toHaveValue('מגדל ארז')
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false')
  })

  it('chooses with the keyboard', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const box = screen.getByRole('combobox', { name: 'אתר' })
    await userEvent.type(box, 'תל אביב')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(onChange).toHaveBeenCalledWith(2)
  })

  it('Escape closes the list without choosing', async () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await userEvent.type(screen.getByRole('combobox', { name: 'אתר' }), 'קניון{Escape}')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('offers a "no site" row and a clear button when optional', async () => {
    const onChange = vi.fn()
    render(<Harness emptyLabel="כל האתרים" onChange={onChange} />)
    await userEvent.click(screen.getByRole('combobox', { name: 'אתר' }))
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('כל האתרים')
    await userEvent.click(screen.getByRole('option', { name: /קניון הפארק/ }))
    await userEvent.click(screen.getByRole('button', { name: 'ניקוי הבחירה' }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})
