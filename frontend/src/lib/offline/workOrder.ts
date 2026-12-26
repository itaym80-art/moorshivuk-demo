import type { QueryClient } from '@tanstack/react-query'
import type { SiteDevices, WorkOrder } from '../types'

/**
 * A work-order stop documented without a connection: show it as done and move on to the next
 * stop on the phone, until the report reaches the server and the real work order is loaded.
 */
export function markStopDocumentedLocally(client: QueryClient, visitId: number): void {
  client.setQueryData<WorkOrder>(['work-order'], (order) => {
    if (!order) return order
    const stops = order.stops.map((s) => (s.visit_id === visitId ? { ...s, status: 'completed' as const } : s))
    const next = stops.find((s) => s.status === 'planned')
    const devices = next ? (client.getQueryData<SiteDevices>(['visit-devices', next.site.id])?.devices ?? []) : []
    return {
      ...order,
      stops,
      next: next ? { ...next, devices } : null,
      documented: stops.filter((s) => s.status === 'completed').length,
    }
  })
}

/** Loads every remaining stop's devices while there is a connection, for use where there is none. */
export function prefetchStops(client: QueryClient, order: WorkOrder, fetchSite: (siteId: number) => Promise<SiteDevices>): void {
  for (const stop of order.stops) {
    if (stop.status !== 'planned') continue
    void client.prefetchQuery({ queryKey: ['visit-devices', stop.site.id], queryFn: () => fetchSite(stop.site.id) })
  }
}
