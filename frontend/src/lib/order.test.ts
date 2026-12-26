import { describe, expect, it } from 'vitest'
import { applyOrder } from './order'

describe('applyOrder', () => {
  it('keeps the default when nothing is saved', () => {
    expect(applyOrder(['a', 'b', 'c'], null)).toEqual(['a', 'b', 'c'])
  })

  it('follows the saved order', () => {
    expect(applyOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'a', 'b'])
  })

  it('puts a tile added since at the end, and drops one that is gone or repeated', () => {
    expect(applyOrder(['a', 'b', 'c', 'd'], ['c', 'gone', 'a', 'c'])).toEqual(['c', 'a', 'b', 'd'])
  })
})
