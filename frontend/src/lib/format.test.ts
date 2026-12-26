import { describe, expect, it } from 'vitest'
import { addDaysIso, formatDate, formatDays } from './format'

describe('format', () => {
  it('formats a calendar date without shifting it by timezone', () => {
    expect(formatDate('2026-11-05')).toBe('05.11.2026')
  })

  it('formats an instant in Israel time', () => {
    // 23:30 UTC on Nov 5 is already Nov 6 in Israel
    expect(formatDate('2026-11-05T23:30:00Z')).toBe('06.11.2026')
  })

  it('counts days in Hebrew', () => {
    expect(formatDays(0)).toBe('היום')
    expect(formatDays(1)).toBe('יום אחד')
    expect(formatDays(4)).toBe('4 ימים')
  })

  it('adds days across month ends', () => {
    expect(addDaysIso('2026-01-31', 1)).toBe('2026-02-01')
  })
})
