import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { savePhotoLocally } from './photos'
import { memoryStore, offlineStore, useStoreForTests } from './store'
import { type VisitBody, discardVisit, submitVisit, syncVisits, visitQueue } from './visits'

const body: VisitBody = {
  site_id: 7,
  planned_visit_id: null,
  notes: '',
  treatments: [{ device_id: 1, notes: '', photo_id: null }],
  faults: [],
  resolved_faults: [],
}
const ctx = { employeeId: 5, siteName: 'הדקל 2' }
const result = { visit_id: 99, treated_count: 1, fault_count: 0, resolved_fault_count: 0, urgent_fault: false, email: null, from_work_order: false, next_site: null }

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>
let handler: Handler
const calls: { url: string; init: RequestInit }[] = []
const offline: Handler = () => {
  throw new TypeError('Failed to fetch')
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  useStoreForTests(memoryStore())
  calls.length = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    calls.push({ url, init: init ?? {} })
    return handler(url, init ?? {})
  })
})
afterEach(() => vi.restoreAllMocks())

const posted = () => calls.filter((c) => c.url === '/api/visits').map((c) => JSON.parse(String(c.init.body)))

describe('offline visit reports', () => {
  it('sends at once when connected, with an id and the time it was documented', async () => {
    handler = () => json(result, 201)
    const outcome = await submitVisit(body, ctx)
    expect(outcome).toEqual({ status: 'sent', result })
    const [sent] = posted()
    expect(sent.client_ref).toMatch(/^[0-9a-f-]{36}$/)
    expect(Date.parse(sent.documented_at)).toBeLessThanOrEqual(Date.now())
    expect(await offlineStore.all('visits')).toHaveLength(0)
  })

  it('keeps the report on the phone without a connection, then sends the same report later', async () => {
    handler = offline
    const outcome = await submitVisit(body, ctx)
    expect(outcome.status).toBe('queued')
    expect(visitQueue.getSnapshot()).toHaveLength(1)
    const firstTry = posted()[0]

    expect(await syncVisits(ctx.employeeId)).toBe(0) // still offline: kept
    expect(visitQueue.getSnapshot()).toHaveLength(1)

    handler = () => json(result, 201)
    expect(await syncVisits(ctx.employeeId)).toBe(1)
    expect(visitQueue.getSnapshot()).toHaveLength(0)
    const resent = posted().at(-1)
    // The same report: re-sending it is recognised by the server, and it keeps its own time
    expect(resent.client_ref).toBe(firstTry.client_ref)
    expect(resent.documented_at).toBe(firstTry.documented_at)
  })

  it("sends only the signed-in technician's reports", async () => {
    handler = offline
    await submitVisit(body, ctx)
    handler = () => json(result, 201)
    expect(await syncVisits(ctx.employeeId + 1)).toBe(0)
    expect(visitQueue.getSnapshot()).toHaveLength(1)
  })

  it('keeps a refused report with the reason until it is discarded', async () => {
    handler = offline
    const outcome = await submitVisit(body, ctx)
    handler = () => json({ detail: 'האתר אינו פעיל.' }, 400)
    await syncVisits(ctx.employeeId)
    expect(visitQueue.getSnapshot()[0].error).toBe('האתר אינו פעיל.')
    if (outcome.status !== 'queued') throw new Error('expected a queued report')
    await discardVisit(outcome.visit.ref)
    expect(visitQueue.getSnapshot()).toHaveLength(0)
  })

  it('uploads photos taken without a connection just before the report', async () => {
    const localId = await savePhotoLocally(new Blob(['jpeg'], { type: 'image/jpeg' }))
    handler = offline
    await submitVisit({ ...body, treatments: [{ device_id: 1, notes: '', photo_id: localId }] }, ctx)

    handler = (url) => (url === '/api/photos' ? json({ id: 'server-photo', width: 1, height: 1, size_bytes: 4 }, 201) : json(result, 201))
    await syncVisits(ctx.employeeId)
    expect(posted().at(-1).treatments[0].photo_id).toBe('server-photo')
    expect(await offlineStore.get('photos', localId)).toBeUndefined() // the phone's copy is gone
  })

  it('reports a real error at once instead of keeping it', async () => {
    handler = () => json({ detail: 'יש לסמן "טופל" לפחות במכשיר אחד, או לדווח על תקלה.' }, 400)
    await expect(submitVisit(body, ctx)).rejects.toThrow('יש לסמן')
    expect(await offlineStore.all('visits')).toHaveLength(0)
  })
})
