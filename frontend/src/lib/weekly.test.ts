import { describe, expect, it } from 'vitest'
import type { DueDevice, SiteDue } from './types'
import { firstDueDate, sortByDueDate } from './weekly'

const device = (id: number, date: string | null): DueDevice => ({
  id,
  serial_number: `S${id}`,
  location: null,
  scent: null,
  service_interval_rounds: 1,
  rounds_until_service: date ? 1 : null,
  last_treated_at: null,
  next_service_date: date,
})
const site = (id: number, ...dates: (string | null)[]): SiteDue => ({
  site: { id, name: `אתר ${id}` },
  city: 'x',
  active_count: dates.length,
  due_count: dates.length,
  overdue_count: 0,
  next_due_in: null,
  in_general_round: true,
  devices: dates.map((d, i) => device(id * 10 + i, d)),
})

describe('weekly recommendation order', () => {
  it('finds the earliest date of a site', () => {
    expect(firstDueDate(site(1, '2026-12-16', '2026-12-14').devices)).toBe('2026-12-14')
    expect(firstDueDate(site(1, null).devices)).toBeNull()
  })

  it('puts the nearest date first, by the earliest device of each site, and the late ones before', () => {
    const sorted = sortByDueDate([site(1, '2026-12-17'), site(2, '2026-12-19', '2026-12-13'), site(3, '2026-12-05'), site(4, '2026-12-15')])
    expect(sorted.map((s) => s.site.id)).toEqual([3, 2, 4, 1])
    // and each site's devices by date
    expect(sorted[1].devices.map((d) => d.next_service_date)).toEqual(['2026-12-13', '2026-12-19'])
  })

  it('keeps the route order between equal dates, and does not change the input', () => {
    const input = [site(1, '2026-12-15'), site(2, '2026-12-15'), site(3, '2026-12-14')]
    expect(sortByDueDate(input).map((s) => s.site.id)).toEqual([3, 1, 2])
    expect(input.map((s) => s.site.id)).toEqual([1, 2, 3])
  })
})
