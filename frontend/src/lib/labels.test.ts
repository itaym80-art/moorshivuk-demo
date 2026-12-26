import { describe, expect, it } from 'vitest'
import { ladderList } from './labels'

describe('ladderList', () => {
  it('shows just the site ladder when every device needs the same', () => {
    expect(ladderList('small', ['small', 'small'])).toBe('קטן')
    expect(ladderList('none')).toBe('לא נדרש')
  })

  it('lists every ladder the site needs, the site ladder first, without repeats', () => {
    expect(ladderList('small', ['large', 'small', 'large'])).toBe('קטן, גדול')
    expect(ladderList('none', ['on_site', 'large'])).toBe('לא נדרש, יש במקום, גדול')
  })
})
