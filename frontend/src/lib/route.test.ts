import { describe, expect, it } from 'vitest'
import { reverseRoute } from './route'

const site = (name: string, group: string | null = null) => ({ name, group })
const names = (list: { name: string }[]) => list.map((s) => s.name)
const groupOf = (s: { group: string | null }) => s.group

describe('reverseRoute', () => {
  it('reverses a route with no fixed-order groups', () => {
    expect(names(reverseRoute([site('א'), site('ב'), site('ג')], groupOf))).toEqual(['ג', 'ב', 'א'])
  })

  it('keeps a fixed-order group together and in its order', () => {
    const route = [
      site('רמלה'),
      site('תמרים', 'ראשון'),
      site('רימונים', 'ראשון'),
      site('ברושים', 'ראשון'),
      site('חולון'),
      site('תל אביב'),
    ]
    expect(names(reverseRoute(route, groupOf))).toEqual(['תל אביב', 'חולון', 'תמרים', 'רימונים', 'ברושים', 'רמלה'])
  })

  it('treats the same group name apart when its sites are not next to each other', () => {
    const route = [site('א', 'x'), site('ב'), site('ג', 'x')]
    expect(names(reverseRoute(route, groupOf))).toEqual(['ג', 'ב', 'א'])
  })
})
