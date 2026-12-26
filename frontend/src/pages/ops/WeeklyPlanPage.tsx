import { useQuery } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router'
import { OpenFaultsBadge, ScentTag, ServiceCountdown } from '../../components/badges'
import { KpiChip, Ltr, PageHeader } from '../../components/layout'
import { Alert, Badge, Button, Card, EmptyState, Spinner } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { addDays, formatDate, formatDay, formatNumber, todayIso } from '../../lib/format'
import { serviceIntervalLabel } from '../../lib/labels'
import type { OpenFaultsAtSite, RoundPreview, SiteDue } from '../../lib/types'
import { firstDueDate, sortByDueDate } from '../../lib/weekly'

/**
 * What to treat in the coming week: every device whose date (last treatment + 4, 8 or 12 weeks,
 * by its frequency) falls by the end of the week, and the late ones - by site, in route order.
 * New sites whose devices were never treated are listed apart.
 */
export default function WeeklyPlanPage() {
  const due = useQuery({ queryKey: ['rounds', 'due'], queryFn: () => api.get<SiteDue[]>('/rounds/due') })
  // Sites with a fault waiting to be handled: flagged, and listed even with nothing due
  const faults = useQuery({ queryKey: ['faults', 'open-by-site'], queryFn: () => api.get<OpenFaultsAtSite[]>('/faults/open-by-site') })
  const openFaults = useMemo(() => new Map((faults.data ?? []).map((f) => [f.site.id, f.open_faults])), [faults.data])
  const sites = due.data ?? []
  // Nearest date first - the late ones, then this week from the earliest day to the furthest
  const scheduled = useMemo(() => sortByDueDate(sites.filter((s) => s.devices.some((d) => d.rounds_until_service !== null))), [sites])
  const fresh = useMemo(() => sites.filter((s) => s.devices.every((d) => d.rounds_until_service === null)), [sites])
  const ids = useMemo(() => scheduled.map((s) => s.site.id).sort((a, b) => a - b), [scheduled])
  const preview = useQuery({
    queryKey: ['rounds', 'preview', ids],
    queryFn: () => api.post<RoundPreview>('/rounds/preview', { site_ids: ids }),
    enabled: ids.length > 0,
  })
  const weekEnd = addDays(todayIso(), 7)
  const deviceCount = scheduled.reduce((n, s) => n + s.devices.filter((d) => d.rounds_until_service !== null).length, 0)
  const overdue = scheduled.reduce((n, s) => n + s.overdue_count, 0)

  return (
    <>
      <PageHeader
        title="המלצה לשבוע הקרוב"
        subtitle={`המכשירים שמועד הטיפול שלהם עד ${formatDay(weekEnd)}, וגם אלה שבאיחור. סבב = 4 שבועות: מכשיר "כל סבב" בתורו 4 שבועות אחרי הטיפול האחרון, "כל 2" אחרי 8 ו"כל 3" אחרי 12. האתרים מסודרים לפי התאריך: מהקרוב ביותר ועד הרחוק.`}
        back="/ops"
        actions={
          <Link to="/ops/rounds/new">
            <Button icon={<Truck className="size-4" />}>בניית סבב מההמלצה</Button>
          </Link>
        }
      />
      {due.isPending ? (
        <Spinner />
      ) : due.isError ? (
        <Alert>{errorMessage(due.error)}</Alert>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiChip value={scheduled.length} label="אתרים לטיפול" />
            <KpiChip value={deviceCount} label="מכשירים בתורם" />
            <KpiChip value={overdue} label="מכשירים באיחור" tone={overdue > 0 ? 'urgent' : undefined} />
            <KpiChip value={fresh.length} label="אתרים חדשים שטרם טופלו" />
          </div>

          {scheduled.length === 0 ? (
            <EmptyState>אין מכשירים שמגיע תורם בשבוע הקרוב.</EmptyState>
          ) : (
            <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
              <div className="space-y-3">
                {scheduled.map((s) => (
                  <SiteCard key={s.site.id} site={s} openFaults={openFaults.get(s.site.id)} />
                ))}
              </div>
              <div className="lg:sticky lg:top-20 lg:self-start">
                <Card title="ריחות להבאה">
                  {preview.isPending ? (
                    <Spinner />
                  ) : preview.isError ? (
                    <Alert>{errorMessage(preview.error)}</Alert>
                  ) : (
                    <ul className="space-y-2">
                      {preview.data.needs.map((n) => (
                        <li key={n.material.id} className="flex items-center justify-between gap-2">
                          <ScentTag scent={n.material.name} size="sm" />
                          <span className="text-sm">
                            <strong>{formatNumber(n.liters)}</strong> ליטר · {n.device_count} מכשירים
                          </span>
                        </li>
                      ))}
                      <li className="border-t border-line pt-2 text-sm font-bold">סה"כ {formatNumber(preview.data.total_liters)} ליטר</li>
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          )}

          <FaultSitesCard sites={(faults.data ?? []).filter((f) => !scheduled.some((s) => s.site.id === f.site.id))} />

          {fresh.length > 0 && (
            <Card title={`אתרים חדשים שטרם טופלו (${fresh.length})`} className="mt-5">
              <p className="mb-2 text-sm text-muted">אין להם עדיין מועד לפי תדירות - מוסיפים אותם לסבב ידנית.</p>
              <p className="text-sm">{fresh.map((s) => `${s.site.name} (${s.city})`).join(' · ')}</p>
            </Card>
          )}
        </>
      )}
    </>
  )
}

/** Sites with an open fault and nothing due this week - so a visit for the fault is not forgotten. */
function FaultSitesCard({ sites }: { sites: OpenFaultsAtSite[] }) {
  if (sites.length === 0) return null
  return (
    <Card title={`אתרים עם תקלה פתוחה (${sites.length})`} className="mt-5">
      <p className="-mt-1 mb-2 text-sm text-muted">אין בהם מכשירים בתורם השבוע, אבל יש תקלה שמחכה לטיפול.</p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {sites.map((s) => (
          <li key={s.site.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
            <span>
              <span className="font-semibold">{s.site.name}</span> <span className="text-muted">{s.city}</span>
            </span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {s.urgent > 0 && <Badge tone="red">{s.urgent} דחופות</Badge>}
              <OpenFaultsBadge count={s.open_faults} />
              מאז {formatDate(s.oldest_reported_at)}
            </span>
          </li>
        ))}
      </ul>
      <Link to="/ops/faults?status=open" className="mt-3 inline-block text-sm font-semibold text-accent hover:underline">
        לכל התקלות הפתוחות
      </Link>
    </Card>
  )
}

function SiteCard({ site, openFaults }: { site: SiteDue; openFaults?: number }) {
  const devices = site.devices.filter((d) => d.rounds_until_service !== null)
  const first = firstDueDate(devices)
  const newOnes = site.devices.length - devices.length
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {site.site.name}
          <span className="text-sm font-normal text-muted">{site.city}</span>
          {site.overdue_count > 0 && <Badge tone="red">{site.overdue_count} באיחור</Badge>}
          {!site.in_general_round && <Badge tone="gray">לא בסבב הכללי</Badge>}
          <OpenFaultsBadge count={openFaults} />
        </span>
      }
    >
      <p className="-mt-1 mb-2 text-sm text-muted">
        {site.due_count} מתוך {site.active_count} מכשירים בתורם{newOnes > 0 && ` · ${newOnes} חדשים שטרם טופלו`}
        {first && ` · המועד הקרוב ביותר: ${formatDate(first)}`}
      </p>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <ScentTag scent={d.scent} size="sm" />
              <Ltr>{d.serial_number}</Ltr>
              {d.location && <span className="text-muted">· {d.location}</span>}
            </span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
              {serviceIntervalLabel[d.service_interval_rounds]} · טופל {formatDate(d.last_treated_at)}
              <ServiceCountdown rounds={d.rounds_until_service} date={d.next_service_date} />
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
