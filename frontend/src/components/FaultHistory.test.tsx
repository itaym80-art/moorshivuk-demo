import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { VisitFault } from '../lib/types'
import { FaultHistory, repeatCounts } from './FaultHistory'

const fault = (id: number, device: string | null, resolved = false): VisitFault => ({
  id,
  severity: 'medium',
  description: `תקלה ${id}`,
  parts: [],
  device_serial: device,
  photo_id: null,
  reported_at: '2026-10-01T08:00:00Z',
  reporter_type: 'field_technician',
  reported_by: 'טכנאי',
  status: resolved ? 'resolved' : 'open',
  resolution: resolved ? 'הוחלף' : null,
  resolved_at: resolved ? '2026-10-08T08:00:00Z' : null,
  resolved_by: resolved ? 'טכנאי' : null,
})

describe('FaultHistory', () => {
  it('counts faults per device, and the site in general', () => {
    const counts = repeatCounts([fault(1, 'MS-1'), fault(2, 'MS-1'), fault(3, null), fault(4, 'MS-2')])
    expect(Object.fromEntries(counts)).toEqual({ 'MS-1': 2, 'כללי - האתר': 1, 'MS-2': 1 })
  })

  it('marks a device that keeps failing and shows how each fault ended', () => {
    render(<FaultHistory faults={[fault(1, 'MS-1', true), fault(2, 'MS-1'), fault(3, 'MS-2')]} defaultOpen />)
    expect(screen.getByText('היסטוריית תקלות באתר (3)')).toBeInTheDocument()
    expect(screen.getByText('חוזרות: MS-1 (2)')).toBeInTheDocument()
    expect(screen.getAllByText('חוזרת')).toHaveLength(2)
    expect(screen.getByText(/טופלה .* - הוחלף/)).toBeInTheDocument()
    expect(screen.getAllByText('פתוחה')).toHaveLength(2)
  })

  it('says so when the site had no faults', () => {
    render(<FaultHistory faults={[]} />)
    expect(screen.getByText('אין תקלות באתר בשנה האחרונה.')).toBeInTheDocument()
  })
})
