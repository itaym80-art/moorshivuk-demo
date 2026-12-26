import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { clearFieldCache, keepFieldCache } from './cache'

const tech = { id: 1, full_name: 'טכנאי', phone: '0500000000', role: 'field_technician' as const }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

afterEach(() => clearFieldCache())

describe('field data kept on the phone', () => {
  it("keeps a technician's work order and restores it as stale, so screens still refetch", async () => {
    const first = new QueryClient()
    const stop = keepFieldCache(first)
    first.setQueryData(['me'], tech)
    first.setQueryData(['work-order'], { date: '2026-11-08', stops: [] })
    first.setQueryData(['visits'], ['not kept'])
    window.dispatchEvent(new Event('pagehide')) // saved at once when the page goes away
    stop()

    const second = new QueryClient()
    keepFieldCache(second)
    expect(second.getQueryData(['work-order'])).toEqual({ date: '2026-11-08', stops: [] })
    expect(second.getQueryData(['visits'])).toBeUndefined() // only field data is kept
    expect(second.getQueryState(['work-order'])?.isInvalidated).toBe(true)
  })

  it('keeps nothing for other roles, and forgets it all on sign-out', async () => {
    const client = new QueryClient()
    const stop = keepFieldCache(client)
    client.setQueryData(['me'], { ...tech, role: 'operations_manager' })
    client.setQueryData(['work-order'], { stops: [] })
    await wait(600)
    expect(localStorage.length).toBe(0)

    client.setQueryData(['me'], tech)
    await wait(600)
    expect(localStorage.length).toBe(1)
    client.setQueryData(['me'], null) // signed out
    await wait(600)
    expect(localStorage.length).toBe(0)
    stop()
  })
})
