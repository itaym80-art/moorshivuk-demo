/**
 * Visit reports written without a connection (e.g. in an underground car park).
 *
 * A report always carries an id made on the phone (client_ref) and the time it was documented,
 * so sending it again after a dropped connection is safe and it counts for when it was done.
 * When it cannot reach the server it is kept on the phone and sent automatically later -
 * when the connection returns, every 30 seconds, and when the app opens.
 */
import { ApiError, api } from '../api'
import type { FaultSeverity, VisitResult } from '../types'
import { isLocalPhoto, uploadLocalPhoto } from './photos'
import { offlineStore } from './store'

export interface VisitBody {
  site_id: number
  planned_visit_id: number | null
  /** The operations manager documents a visit on an earlier day (YYYY-MM-DD) */
  visit_date?: string
  notes: string
  treatments: { device_id: number; notes: string; photo_id: string | null }[]
  faults: {
    device_id: number | null
    severity: FaultSeverity
    description: string
    photo_id: string | null
    part_ids?: number[]
    /** Handled on the spot */
    handled?: boolean
    resolution?: string
  }[]
  resolved_faults: { fault_id: number; resolution: string }[]
}

interface Payload extends VisitBody {
  client_ref: string
  documented_at: string
}

export interface QueuedVisit {
  ref: string
  /** Only the technician who wrote it sends it (a shared phone must not send it as someone else) */
  employeeId: number
  siteName: string
  queuedAt: string
  payload: Payload
  /** Why the server refused it (it stays until sent again or discarded) */
  error: string | null
}

export type SubmitOutcome = { status: 'sent'; result: VisitResult } | { status: 'queued'; visit: QueuedVisit }

const isOffline = (error: unknown) => error instanceof ApiError && error.status === 0

// ---------------------------------------------------------------- what the UI reads

let snapshot: QueuedVisit[] = []
const listeners = new Set<() => void>()

async function refresh(): Promise<void> {
  const all = await offlineStore.all<QueuedVisit>('visits')
  snapshot = all.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
  listeners.forEach((l) => l())
}

export const visitQueue = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  getSnapshot: (): QueuedVisit[] => snapshot,
  load: refresh,
}

// ---------------------------------------------------------------- sending

/** Uploads photos still on the phone, keeping their server ids on the queued copy as it goes. */
async function withUploadedPhotos(payload: Payload, queued: boolean): Promise<Payload> {
  const next = structuredClone(payload)
  const items = [...next.treatments, ...next.faults]
  for (const item of items) {
    if (!isLocalPhoto(item.photo_id)) continue
    item.photo_id = await uploadLocalPhoto(item.photo_id)
    if (queued) {
      const stored = await offlineStore.get<QueuedVisit>('visits', next.client_ref)
      if (stored) await offlineStore.put('visits', next.client_ref, { ...stored, payload: next })
    }
  }
  return next
}

async function send(payload: Payload, queued: boolean): Promise<VisitResult> {
  return api.post<VisitResult>('/visits', await withUploadedPhotos(payload, queued))
}

/** Sends the report now, or keeps it on the phone when there is no connection. */
export async function submitVisit(body: VisitBody, context: { employeeId: number; siteName: string }): Promise<SubmitOutcome> {
  const payload: Payload = { ...body, client_ref: crypto.randomUUID(), documented_at: new Date().toISOString() }
  try {
    return { status: 'sent', result: await send(payload, false) }
  } catch (error) {
    if (!isOffline(error)) throw error
    const visit: QueuedVisit = {
      ref: payload.client_ref,
      employeeId: context.employeeId,
      siteName: context.siteName,
      queuedAt: payload.documented_at,
      payload,
      error: null,
    }
    await offlineStore.put('visits', visit.ref, visit)
    await refresh()
    return { status: 'queued', visit }
  }
}

let syncing: Promise<number> | null = null

/** Sends the technician's waiting reports, oldest first. Returns how many were sent. */
export function syncVisits(employeeId: number): Promise<number> {
  syncing ??= (async () => {
    let sent = 0
    try {
      const waiting = (await offlineStore.all<QueuedVisit>('visits'))
        .filter((v) => v.employeeId === employeeId)
        .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
      for (const visit of waiting) {
        try {
          await send(visit.payload, true)
          await offlineStore.remove('visits', visit.ref)
          sent++
        } catch (error) {
          if (isOffline(error)) break // still no connection - try again later
          if (error instanceof ApiError && error.status === 401) break // signed out
          const message = error instanceof Error ? error.message : 'שליחת הדיווח נכשלה.'
          await offlineStore.put('visits', visit.ref, { ...visit, error: message })
        }
      }
    } finally {
      syncing = null
      await refresh()
    }
    return sent
  })()
  return syncing
}

/** Drops a waiting report the server refused (the technician decides). */
export async function discardVisit(ref: string): Promise<void> {
  const visit = await offlineStore.get<QueuedVisit>('visits', ref)
  for (const item of visit ? [...visit.payload.treatments, ...visit.payload.faults] : []) {
    if (isLocalPhoto(item.photo_id)) await offlineStore.remove('photos', item.photo_id)
  }
  await offlineStore.remove('visits', ref)
  await refresh()
}
