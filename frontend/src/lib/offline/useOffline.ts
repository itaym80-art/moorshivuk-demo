import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useMe } from '../../auth/auth'
import { type QueuedVisit, syncVisits, visitQueue } from './visits'

const SYNC_EVERY_MS = 30_000

/** Whether the browser thinks it is online (it can be wrong the other way - sends still decide). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/** The signed-in technician's reports waiting on the phone. */
export function useQueuedVisits(): QueuedVisit[] {
  const { data: me } = useMe()
  const all = useSyncExternalStore(visitQueue.subscribe, visitQueue.getSnapshot)
  return me ? all.filter((v) => v.employeeId === me.id) : []
}

/**
 * Sends waiting reports when the app opens, when the connection returns and every 30 seconds,
 * then refreshes what the technician sees.
 */
export function useVisitSync(): () => Promise<number> {
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const employeeId = me?.role === 'field_technician' ? me.id : null

  useEffect(() => {
    void visitQueue.load()
  }, [])

  useEffect(() => {
    if (employeeId === null) return
    const run = async () => {
      if (!visitQueue.getSnapshot().some((v) => v.employeeId === employeeId)) return
      const sent = await syncVisits(employeeId)
      if (sent > 0)
        await Promise.all(
          [['work-order'], ['visits'], ['dashboard'], ['visit-devices']].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
        )
    }
    const start = setTimeout(() => void run(), 1_000) // after the queue loaded
    const every = setInterval(() => void run(), SYNC_EVERY_MS)
    window.addEventListener('online', run)
    return () => {
      clearTimeout(start)
      clearInterval(every)
      window.removeEventListener('online', run)
    }
  }, [employeeId, queryClient])

  return async () => {
    if (employeeId === null) return 0
    const sent = await syncVisits(employeeId)
    if (sent > 0) await queryClient.invalidateQueries()
    return sent
  }
}
