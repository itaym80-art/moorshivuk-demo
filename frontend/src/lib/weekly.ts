import type { DueDevice, SiteDue } from './types'

/** The earliest date of the devices that have one ("YYYY-MM-DD"), or null. */
export function firstDueDate(devices: DueDevice[]): string | null {
  return devices.reduce<string | null>((min, d) => (d.next_service_date && (min === null || d.next_service_date < min) ? d.next_service_date : min), null)
}

/**
 * The weekly recommendation, nearest date first: a site by its earliest device date, and its devices
 * by date. Dates in the past (late) come first, the furthest this week last. Equal dates keep their
 * order (the route order the server sends).
 */
export function sortByDueDate(sites: SiteDue[]): SiteDue[] {
  const byDate = (a: string | null, b: string | null) => (a ?? '9999') < (b ?? '9999') ? -1 : (a ?? '9999') > (b ?? '9999') ? 1 : 0
  return sites
    .map((s) => ({ ...s, devices: [...s.devices].sort((a, b) => byDate(a.next_service_date, b.next_service_date)) }))
    .sort((a, b) => byDate(firstDueDate(a.devices), firstDueDate(b.devices)))
}
