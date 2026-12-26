import { History, Repeat } from 'lucide-react'
import { formatDate } from '../lib/format'
import type { VisitFault } from '../lib/types'
import { SeverityBadge } from './badges'
import { Ltr } from './layout'
import { Badge } from './ui'

const GENERAL = 'כללי - האתר'

/** How many faults each device (or the site in general) had: 2+ means it keeps coming back. */
export function repeatCounts(faults: VisitFault[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const f of faults) {
    const key = f.device_serial ?? GENERAL
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

/**
 * The site's faults over the last year, newest first, so the technician arrives prepared.
 * Collapsed by default; a device with more than one fault is marked as recurring.
 */
export function FaultHistory({ faults, defaultOpen = false }: { faults: VisitFault[]; defaultOpen?: boolean }) {
  if (faults.length === 0) return <p className="text-sm text-muted">אין תקלות באתר בשנה האחרונה.</p>
  const counts = repeatCounts(faults)
  const recurring = [...counts].filter(([, n]) => n > 1)
  return (
    <details open={defaultOpen} className="group rounded-lg border border-line">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-3 font-semibold">
        <History className="size-4 text-muted" aria-hidden />
        היסטוריית תקלות באתר ({faults.length})
        {recurring.length > 0 && (
          <Badge tone="red">
            חוזרות: {recurring.map(([key, n]) => `${key} (${n})`).join(', ')}
          </Badge>
        )}
        <span className="ms-auto text-xs font-normal text-accent group-open:hidden">הצגה</span>
        <span className="ms-auto hidden text-xs font-normal text-accent group-open:inline">הסתרה</span>
      </summary>
      <ul className="divide-y divide-line border-t border-line">
        {faults.map((f) => {
          const key = f.device_serial ?? GENERAL
          const handled = f.resolved_at !== null
          return (
            <li key={f.id} className="px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">{formatDate(f.reported_at)}</span>
                <SeverityBadge severity={f.severity} />
                <span className="font-semibold">{f.device_serial ? <Ltr>{f.device_serial}</Ltr> : GENERAL}</span>
                {(counts.get(key) ?? 0) > 1 && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                    <Repeat className="size-3.5" aria-hidden />
                    חוזרת
                  </span>
                )}
              </div>
              <p className="mt-1">
                {f.parts.length > 0 && <span className="font-semibold">{f.parts.join(', ')} · </span>}
                {f.description}
              </p>
              {handled ? (
                <p className="text-green-800">
                  טופלה {formatDate(f.resolved_at)}
                  {f.resolved_by && ` · ${f.resolved_by}`}
                  {f.resolution && ` - ${f.resolution}`}
                </p>
              ) : (
                <p className="font-semibold text-red-700">פתוחה</p>
              )}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
