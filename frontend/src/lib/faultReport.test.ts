import { describe, expect, it } from 'vitest'
import { handledIn, openFor, shiftMonth } from './faultReport'

describe('faults report helpers', () => {
  it('shifts months across years', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-03', -5)).toBe('2025-10')
    expect(shiftMonth('2026-11', 0)).toBe('2026-11')
  })

  it('says how long a fault was open or took to handle', () => {
    expect(handledIn(0)).toBe('באותו יום')
    expect(handledIn(1)).toBe('תוך יום')
    expect(handledIn(4)).toBe('תוך 4 ימים')
    expect(openFor(0)).toBe('נפתחה היום')
    expect(openFor(1)).toBe('פתוחה יום אחד')
    expect(openFor(12)).toBe('פתוחה 12 ימים')
  })
})
