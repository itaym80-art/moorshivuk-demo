import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronLeft, ClipboardList, History, ListOrdered } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useMe } from '../../auth/auth'
import { OpenFaultsBadge, ScentTag, ServiceCountdown } from '../../components/badges'
import { FaultHistory } from '../../components/FaultHistory'
import { SiteArrival } from '../../components/SiteArrival'
import { useFeedback } from '../../components/feedback'
import { Ltr } from '../../components/layout'
import { Alert, Badge, Button, Card, Spinner, cx } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { ladderLabel } from '../../lib/labels'
import { prefetchStops } from '../../lib/offline/workOrder'
import type { SiteDevices, Stop, WorkOrder } from '../../lib/types'

const dayFmt = new Intl.DateTimeFormat('he-IL', {
  timeZone: 'Asia/Jerusalem',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
})

/** The technician's day: where they are in the work order, the next site in full, every stop, and the other actions. */
export default function TechHome() {
  const { data: me } = useMe()
  const firstName = me?.full_name.split(' ')[0] ?? ''
  const [today] = useState(() => dayFmt.format(new Date()))
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold sm:text-[28px]">שלום, {firstName}</h1>
        <p className="text-muted">{today}</p>
      </div>
      <WorkOrderCard />
      <div className="grid gap-2 sm:grid-cols-3">
        <Link to="/field/visit">
          <Button variant="neutral" className="w-full" icon={<ClipboardList className="size-4" />}>
            תיעוד ביקור לא מתוכנן
          </Button>
        </Link>
        <Link to="/field/fault">
          <Button variant="danger" className="w-full" icon={<AlertTriangle className="size-4" />}>
            דיווח על תקלה
          </Button>
        </Link>
        <Link to="/field/visits">
          <Button variant="neutral" className="w-full" icon={<History className="size-4" />}>
            היסטוריית הביקורים שלי
          </Button>
        </Link>
      </div>
    </div>
  )
}

/** The next site's fault history, so the technician arrives prepared. */
function NextSiteFaults({ siteId }: { siteId: number }) {
  const site = useQuery({
    queryKey: ['visit-devices', siteId],
    queryFn: () => api.get<SiteDevices>(`/sites/${siteId}/devices-for-visit`),
  })
  if (!site.data || site.data.fault_history.length === 0) return null
  return <FaultHistory faults={site.data.fault_history} />
}

/** The day's work order: progress, then everything needed to reach and treat the next site. */
function WorkOrderCard() {
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const order = useQuery({ queryKey: ['work-order'], queryFn: () => api.get<WorkOrder>('/work-order') })
  // While there is a connection, load every stop's devices for use where there is none
  useEffect(() => {
    if (order.data) prefetchStops(queryClient, order.data, (siteId) => api.get<SiteDevices>(`/sites/${siteId}/devices-for-visit`))
  }, [order.data, queryClient])
  const postpone = useMutation({
    mutationFn: (visitId: number) => api.post<WorkOrder>(`/work-order/${visitId}/postpone`),
    onSuccess: (data) => {
      queryClient.setQueryData(['work-order'], data)
      toast('האתר הועבר לסוף סדר העבודה.')
    },
    onError: (error) => toast(errorMessage(error), 'error'),
  })

  if (order.isPending)
    return (
      <Card>
        <Spinner />
      </Card>
    )
  // Without a connection the copy kept on the phone is shown
  if (!order.data) return <Alert>{errorMessage(order.error)}</Alert>
  const wo = order.data
  const next = wo.next
  const remaining = wo.stops.filter((s) => s.status === 'planned')

  if (wo.total === 0)
    return (
      <Card title="סדר העבודה להיום">
        <p className="mb-4 text-muted">עדיין לא סודר סדר עבודה להיום. בוחרים את האתרים ואת הסדר, ומכאן מתעדים ביקור אחר ביקור.</p>
        <Link to="/field/work-order">
          <Button size="lg" className="w-full" icon={<ListOrdered className="size-5" />}>
            סידור סדר העבודה להיום
          </Button>
        </Link>
      </Card>
    )

  return (
    <>
      <Card
        title="סדר העבודה להיום"
        actions={
          <Link to="/field/work-order">
            <Button size="sm" variant="secondary" icon={<ListOrdered className="size-4" />}>
              עריכה
            </Button>
          </Link>
        }
      >
        <DayProgress order={wo} remaining={remaining} />
        {!next ? (
          <p className="mt-4 flex items-center gap-2 text-lg font-bold text-green-700">
            <CheckCircle2 className="size-6" aria-hidden />
            סיימת את כל האתרים בסדר העבודה להיום.
          </p>
        ) : (
          <div className="mt-4 space-y-4 border-t border-line pt-4">
            <div>
              <p className="text-sm font-semibold text-accent">האתר הבא</p>
              <h2 className="text-2xl font-bold">{next.site.name}</h2>
              {next.open_faults > 0 && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-red-700">
                  <OpenFaultsBadge count={next.open_faults} />
                  יש באתר תקלה שמחכה לטיפול - היא תופיע בתיעוד הביקור.
                </p>
              )}
              <p className="text-muted">{next.site.address}</p>
            </div>
            <SiteArrival site={next.site} devices={next.devices} />
            <NextSiteFaults siteId={next.site.id} />
            <div>
              <h3 className="mb-2 font-bold">
                מכשירים באתר ({next.devices.length}){next.due_count > 0 && <span className="font-normal text-muted"> · {next.due_count} בתורם</span>}
              </h3>
              {next.devices.length === 0 ? (
                <p className="text-sm text-muted">אין מכשירים פעילים באתר זה.</p>
              ) : (
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {next.devices.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <span className="flex flex-wrap items-center gap-2">
                        <ScentTag scent={d.scent} size="sm" />
                        <Ltr>{d.serial_number}</Ltr>
                        {d.location && <span className="text-muted">· {d.location}</span>}
                      </span>
                      <span className="flex items-center gap-2 text-muted">
                        סולם {ladderLabel[d.ladder_required]}
                        <ServiceCountdown rounds={d.rounds_until_service} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <Link to={`/field/visit/${next.visit_id}`}>
                <Button size="lg" className="w-full" icon={<ClipboardList className="size-5" />}>
                  תיעוד ביקור באתר זה
                </Button>
              </Link>
              <Button
                size="lg"
                variant="neutral"
                disabled={remaining.length < 2}
                loading={postpone.isPending}
                onClick={() => postpone.mutate(next.visit_id)}
              >
                דחייה לסוף הסדר
              </Button>
            </div>
          </div>
        )}
      </Card>
      <StopList stops={wo.stops} nextVisitId={next?.visit_id ?? null} />
    </>
  )
}

/** "3 of 7 sites documented" with a bar, and how many devices are due at the sites still to go. */
function DayProgress({ order, remaining }: { order: WorkOrder; remaining: Stop[] }) {
  const percent = order.total ? Math.round((order.documented / order.total) * 100) : 0
  const dueLeft = remaining.reduce((n, s) => n + s.due_count, 0)
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-bold">
          תועדו {order.documented} מתוך {order.total} אתרים
        </span>
        {remaining.length > 0 && (
          <span className="text-sm text-muted">
            נותרו {remaining.length} אתרים · {dueLeft} מכשירים בתורם
          </span>
        )}
      </div>
      <progress
        className="h-2.5 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-chip [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-accent"
        aria-label="התקדמות סדר העבודה"
        value={order.documented}
        max={order.total}
      >
        {percent}%
      </progress>
    </div>
  )
}

/** Every stop of the day in order: done, next, still to go - any planned stop can be documented from here. */
function StopList({ stops, nextVisitId }: { stops: Stop[]; nextVisitId: number | null }) {
  if (stops.length < 2) return null
  return (
    <Card title="העצירות היום">
      <ol className="divide-y divide-line">
        {stops.map((s, i) => {
          const done = s.status === 'completed'
          const content = (
            <>
              <span className={cx('w-6 shrink-0 text-center font-bold', done ? 'text-green-700' : 'text-accent')}>
                {done ? <CheckCircle2 className="mx-auto size-5" aria-label="תועד" /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate font-semibold', done && 'text-muted line-through')}>{s.site.name}</span>
                <span className="block truncate text-xs text-muted">{s.site.address}</span>
              </span>
              {!done && s.due_count > 0 && <Badge tone="amber">{s.due_count} בתורם</Badge>}
              {!done && <OpenFaultsBadge count={s.open_faults} />}
              {s.visit_id === nextVisitId && <Badge tone="blue">הבא</Badge>}
              {!done && <ChevronLeft className="size-4 shrink-0 text-muted" aria-hidden />}
            </>
          )
          return (
            <li key={s.visit_id}>
              {done ? (
                <div className="flex items-center gap-3 py-2.5">{content}</div>
              ) : (
                <Link to={`/field/visit/${s.visit_id}`} className="flex items-center gap-3 py-2.5 hover:bg-chip/40" aria-label={`תיעוד ביקור ב${s.site.name}`}>
                  {content}
                </Link>
              )}
            </li>
          )
        })}
      </ol>
    </Card>
  )
}
