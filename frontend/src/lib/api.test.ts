import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api, setUnauthorizedHandler } from './api'

function mockFetch(status: number, body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
}

afterEach(() => vi.restoreAllMocks())

describe('api', () => {
  it('sends the CSRF header and JSON body', async () => {
    const spy = mockFetch(200, { ok: true })
    await api.post('/sites', { name: 'x' })
    const [url, init] = spy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/sites')
    expect((init.headers as Record<string, string>)['X-Requested-With']).toBe('fetch')
    expect(init.body).toBe('{"name":"x"}')
  })

  it('turns structured errors into ApiError with code and fields', async () => {
    mockFetch(422, { detail: { message: 'יש לתקן', fields: { name: 'שדה חובה.' }, code: 'x' } })
    const error = await api.post('/sites', {}).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).fields.name).toBe('שדה חובה.')
    expect((error as ApiError).code).toBe('x')
  })

  it('reports an expired session', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    mockFetch(401, { detail: 'נדרשת התחברות.' })
    await expect(api.get('/sites')).rejects.toThrow('נדרשת התחברות.')
    expect(handler).toHaveBeenCalledOnce()
  })

  it('maps network failures to a Hebrew message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(api.get('/x')).rejects.toThrow(/אין חיבור לשרת/)
  })

  it('drops empty query parameters', async () => {
    const spy = mockFetch(200, [])
    await api.get('/devices', { site_id: '', status: 'active', q: undefined })
    expect(spy.mock.calls[0][0]).toBe('/api/devices?status=active')
  })
})
