import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { WorkOrderSite } from '../../lib/types'
import { RouteButtons } from './WorkOrderPage'

const site = (
  id: number,
  name: string,
  route_group: WorkOrderSite['route_group'],
  { due = 1, group = null, general = true }: { due?: number; group?: string | null; general?: boolean } = {},
): WorkOrderSite => ({
  id,
  name,
  address: name,
  open_faults: 0,
  city: 'x',
  route_group,
  fixed_order_group: group,
  active_device_count: 1,
  due_count: due,
  overdue_count: 0,
  in_general_round: general,
  planned_days: [],
})

const CENTER = 'הוספת מסלול מרכז (מודיעין עד תל אביב)'

describe('RouteButtons', () => {
  it("adds a route's sites in its regular order, or reversed", async () => {
    const sites = [site(1, 'מודיעין', 'center'), site(2, 'רמלה', 'center'), site(3, 'תל אביב', 'center'), site(4, 'נתניה', 'sharon')]
    const onAdd = vi.fn()
    render(<RouteButtons sites={sites} onAdd={onAdd} onEdit={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: `${CENTER} לפי הסדר` }))
    expect(onAdd).toHaveBeenLastCalledWith([sites[0], sites[1], sites[2]])
    await userEvent.click(screen.getByRole('button', { name: `${CENTER} בסדר הפוך` }))
    expect(onAdd).toHaveBeenLastCalledWith([sites[2], sites[1], sites[0]])
    await userEvent.click(screen.getByRole('button', { name: 'הוספת מסלול נתניה, פתח תקווה וגבעת הדמו לפי הסדר' }))
    expect(onAdd).toHaveBeenLastCalledWith([sites[3]])
  })

  it('in reverse, a fixed-order group stays together and in its order', async () => {
    const sites = [
      site(1, 'רמלה', 'center'),
      site(2, 'תמרים', 'center', { group: 'ראשון לציון' }),
      site(3, 'רימונים', 'center', { group: 'ראשון לציון' }),
      site(4, 'תל אביב', 'center'),
    ]
    const onAdd = vi.fn()
    render(<RouteButtons sites={sites} onAdd={onAdd} onEdit={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: `${CENTER} בסדר הפוך` }))
    expect(onAdd).toHaveBeenLastCalledWith([sites[3], sites[1], sites[2], sites[0]])
  })

  it('adds only the sites with devices due this round', async () => {
    // A site whose devices are treated every 2nd round, and were treated last round, is skipped
    const sites = [site(1, 'מודיעין', 'center'), site(2, 'פעם בחודשיים', 'center', { due: 0 }), site(3, 'תל אביב', 'center')]
    const onAdd = vi.fn()
    render(<RouteButtons sites={sites} onAdd={onAdd} onEdit={vi.fn()} />)
    expect(screen.getByText('(2 מתוך 3 אתרים בתורם)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: `${CENTER} לפי הסדר` }))
    expect(onAdd).toHaveBeenLastCalledWith([sites[0], sites[2]])
  })

  it('says so when nothing on a route is due', () => {
    render(<RouteButtons sites={[site(1, 'נתניה', 'sharon', { due: 0 })]} onAdd={vi.fn()} onEdit={vi.fn()} />)
    expect(screen.getByText('אין כרגע אתרים עם מכשירים בתורם במסלול הזה.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /הוספת מסלול/ })).not.toBeInTheDocument()
  })

  it("leaves out sites that are not in the general round (someone else's)", async () => {
    const sites = [site(1, 'מודיעין', 'center'), site(2, 'ירושלים', 'center', { general: false }), site(3, 'תל אביב', 'center')]
    const onAdd = vi.fn()
    render(<RouteButtons sites={sites} onAdd={onAdd} onEdit={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: `${CENTER} לפי הסדר` }))
    expect(onAdd).toHaveBeenLastCalledWith([sites[0], sites[2]])
  })

  it('opens the routes editor, even when no site is on a route yet', async () => {
    const onEdit = vi.fn()
    render(<RouteButtons sites={[]} onAdd={vi.fn()} onEdit={onEdit} />)
    await userEvent.click(screen.getByRole('button', { name: 'עריכת מסלולים' }))
    expect(onEdit).toHaveBeenCalledOnce()
  })
})
