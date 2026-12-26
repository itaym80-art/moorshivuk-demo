import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownNarrowWide, ArrowUpNarrowWide, CalendarDays, CheckCircle2, Pencil, Plus, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { OpenFaultsBadge } from '../../components/badges'
import { SiteSearchBox } from '../../components/SiteSearchBox'
import { SortableList } from '../../components/SortableList'
import { useFeedback } from '../../components/feedback'
import { PageHeader } from '../../components/layout'
import { Alert, Badge, Button, Card, Spinner, cx } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { addDays, formatDate, formatDay, todayIso } from '../../lib/format'
import { routeGroupLabel } from '../../lib/labels'
import { RoutesEditor } from './RoutesEditor'
import { reverseRoute } from '../../lib/route'
import type { PlannedDay, RouteGroup, WorkOrder, WorkOrderSite } from '../../lib/types'

interface PendingStop {
  siteId: number
  name: string
  devices: number
}

/** How far ahead a work order can be planned (the server checks the same) */
const PLAN_AHEAD_DAYS = 90

/** Today's query key is the one the home screen and the offline copy use */
const workOrderKey = (day: string, today: string) => (day === today ? ['work-order'] : ['work-order', 'day', day])

/**
 * Choose a day's sites and their order - today, or a day ahead (saved and edited until that day).
 * Documented stops stay first and are locked.
 */
export default function WorkOrderPage() {
  const today = todayIso()
  const [params, setParams] = useSearchParams()
  const asked = params.get('day')
  const day = asked && asked >= today ? asked : today
  const order = useQuery({
    queryKey: workOrderKey(day, today),
    queryFn: () => api.get<WorkOrder>('/work-order', day === today ? undefined : { day }),
  })
  const setDay = (d: string) => setParams(d === today ? {} : { day: d }, { replace: true })
  const picker = <DayPicker day={day} today={today} onChange={setDay} />
  if (order.data) return <WorkOrderEditor key={day} order={order.data} isToday={day === today} picker={picker} />
  return (
    <>
      <PageHeader title="סדר העבודה שלי" back="/field" />
      {picker}
      {/* Without a connection the copy kept on the phone is shown */}
      {order.isPending ? <Spinner /> : <Alert>{errorMessage(order.error)}</Alert>}
    </>
  )
}

/** Today, tomorrow, any day ahead, and the days already planned. */
function DayPicker({ day, today, onChange }: { day: string; today: string; onChange: (day: string) => void }) {
  const planned = useQuery({ queryKey: ['work-order', 'days'], queryFn: () => api.get<PlannedDay[]>('/work-order/days') })
  const tomorrow = addDays(today, 1)
  const chip = (d: string, label: string, extra?: string) => (
    <button
      key={d}
      type="button"
      aria-pressed={day === d}
      onClick={() => onChange(d)}
      className={cx(
        'rounded-full border px-3 py-1.5 text-sm font-semibold transition',
        day === d ? 'border-accent bg-accent text-white' : 'border-line bg-card hover:border-accent',
      )}
    >
      {label}
      {extra && <span className="font-normal opacity-80"> · {extra}</span>}
    </button>
  )
  const ahead = (planned.data ?? []).filter((p) => p.date !== tomorrow)
  const tomorrowPlanned = planned.data?.find((p) => p.date === tomorrow)
  return (
    <div className="mb-4 rounded-xl border border-line bg-card p-3">
      <div className="mb-2 flex items-center gap-2 text-sm font-bold">
        <CalendarDays className="size-4 text-accent" aria-hidden />
        לאיזה יום בונים את הסבב?
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {chip(today, 'היום')}
        {chip(tomorrow, 'מחר', tomorrowPlanned && `${tomorrowPlanned.total} אתרים`)}
        {ahead.map((p) => chip(p.date, formatDay(p.date), `${p.total} אתרים`))}
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">תאריך אחר:</span>
          <input
            type="date"
            aria-label="תאריך הסבב"
            value={day}
            min={today}
            max={addDays(today, PLAN_AHEAD_DAYS)}
            onChange={(e) => e.target.value && onChange(e.target.value)}
            className="h-9 rounded-lg border border-line bg-field px-2 text-[16px]"
          />
        </label>
      </div>
      {planned.data && planned.data.length > 0 && (
        <p className="mt-2 text-xs text-muted">ליד כל יום שיש לו סבב שמור מופיע מספר האתרים. אפשר לפתוח כל יום ולערוך אותו עד שמגיע.</p>
      )}
    </div>
  )
}

/**
 * The company's fixed routes (each done on its own day): add all of a route's sites at once,
 * in its regular order or in the opposite direction.
 */
export function RouteButtons({
  sites,
  onAdd,
  onEdit,
}: {
  sites: WorkOrderSite[]
  onAdd: (sites: WorkOrderSite[]) => void
  onEdit: () => void
}) {
  // Only sites with devices due this round: some devices are treated every 2nd or 3rd round only
  const groups = (Object.keys(routeGroupLabel) as RouteGroup[])
    .map((group) => {
      // Only the general round's sites: sites someone else takes care of are added by hand
      const all = sites.filter((s) => s.route_group === group && s.in_general_round)
      return [group, all.filter((s) => s.due_count > 0), all.length] as const
    })
    .filter(([, , total]) => total > 0)
  return (
    <div className="mb-3 space-y-2 rounded-lg bg-page p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold">מסלולים קבועים</p>
        <Button size="sm" variant="neutral" icon={<Pencil className="size-4" />} onClick={onEdit}>
          עריכת מסלולים
        </Button>
      </div>
      {groups.map(([group, list, total]) => (
        <div key={group} className="space-y-1.5 border-t border-line pt-2 first-of-type:border-0 first-of-type:pt-0">
          <p className="text-sm">
            <span className="font-semibold">הוספת מסלול:</span> {routeGroupLabel[group]} <span className="text-muted">
              ({list.length === total ? `${total} אתרים` : `${list.length} מתוך ${total} אתרים בתורם`})
            </span>
          </p>
          {list.length === 0 ? (
            <p className="text-xs text-muted">אין כרגע אתרים עם מכשירים בתורם במסלול הזה.</p>
          ) : (
          <div className="grid grid-cols-2 gap-2">
          <Button size="sm" variant="secondary" icon={<ArrowDownNarrowWide className="size-4" />} aria-label={`הוספת מסלול ${routeGroupLabel[group]} לפי הסדר`} onClick={() => onAdd(list)}>
            לפי הסדר
          </Button>
          <Button size="sm" variant="secondary" icon={<ArrowUpNarrowWide className="size-4" />} aria-label={`הוספת מסלול ${routeGroupLabel[group]} בסדר הפוך`} onClick={() => onAdd(reverseRoute(list, (s) => s.fixed_order_group))}>
            בסדר הפוך
          </Button>
          </div>
          )}
        </div>
      ))}
    </div>
  )
}

/** Sites grouped by city, keeping the route order (a city's group starts where it first appears). */
function byCity(sites: WorkOrderSite[]): [string, WorkOrderSite[]][] {
  const groups = new Map<string, WorkOrderSite[]>()
  for (const s of sites) groups.set(s.city, [...(groups.get(s.city) ?? []), s])
  return [...groups]
}

function WorkOrderEditor({ order, isToday, picker }: { order: WorkOrder; isToday: boolean; picker: ReactNode }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { alert } = useFeedback()
  const sites = useQuery({ queryKey: ['work-order', 'sites'], queryFn: () => api.get<WorkOrderSite[]>('/work-order/sites') })
  // Edited locally; written to the server only on save
  const [pending, setPending] = useState<PendingStop[]>(() =>
    order.stops
      .filter((s) => s.status === 'planned')
      .map((s) => ({ siteId: s.site.id, name: s.site.name, devices: s.active_device_count })),
  )
  const [search, setSearch] = useState('')
  const [editingRoutes, setEditingRoutes] = useState(false)

  const save = useMutation({
    mutationFn: () =>
      api.put<WorkOrder>('/work-order', { site_ids: pending.map((p) => p.siteId), day: isToday ? null : order.date }),
    onSuccess: async (data) => {
      queryClient.setQueryData(isToday ? ['work-order'] : ['work-order', 'day', order.date], data)
      await queryClient.invalidateQueries({ queryKey: ['work-order', 'days'] })
      await queryClient.invalidateQueries({ queryKey: ['work-order', 'sites'] })
      if (!isToday) {
        await alert({
          title: 'נשמר',
          message:
            data.total > 0
              ? `הסבב ל${formatDay(data.date)} נשמר (${data.total} אתרים).\nאפשר לחזור ולערוך אותו עד אותו יום.`
              : `הסבב ל${formatDay(data.date)} נמחק - לא נשארו בו אתרים.`,
          tone: 'success',
        })
        return
      }
      await alert({
        title: 'נשמר',
        message: data.next ? `סדר העבודה נשמר.\nהאתר הבא: ${data.next.site.name}` : 'סדר העבודה נשמר.',
        tone: 'success',
      })
      navigate('/field')
    },
    onError: (error) => void alert({ title: 'שמירת סדר העבודה נכשלה', message: errorMessage(error), tone: 'error' }),
  })

  const completed = order.stops.filter((s) => s.status === 'completed')
  const taken = new Set([...completed.map((s) => s.site.id), ...pending.map((p) => p.siteId)])
  const term = search.trim()
  const available = (sites.data ?? []).filter(
    (s) => !taken.has(s.id) && (!term || s.name.includes(term) || s.address.includes(term) || s.city.includes(term)),
  )
  const dueAvailable = available.filter((s) => s.due_count > 0)

  const add = (s: WorkOrderSite) => setPending((p) => [...p, { siteId: s.id, name: s.name, devices: s.active_device_count }])
  const remove = (siteId: number) => setPending((p) => p.filter((x) => x.siteId !== siteId))
  // The company's geographic route order (the sites list comes in that order)
  const routePosition = new Map((sites.data ?? []).map((s, i) => [s.id, i]))
  const groupOf = new Map((sites.data ?? []).map((s) => [s.id, s.fixed_order_group]))
  const byRoute = (reverse: boolean) =>
    setPending((p) => {
      const sorted = [...p].sort(
        (a, b) => (routePosition.get(a.siteId) ?? Infinity) - (routePosition.get(b.siteId) ?? Infinity),
      )
      return reverse ? reverseRoute(sorted, (stop) => groupOf.get(stop.siteId)) : sorted
    })

  // The routes screen replaces the page; the unsaved day stays as it is
  if (editingRoutes) return <RoutesEditor onDone={() => setEditingRoutes(false)} />

  return (
    <>
      <PageHeader
        title={isToday ? `סדר העבודה שלי - ${formatDate(order.date)}` : `סבב מתוכנן - ${formatDay(order.date)}`}
        subtitle={
          isToday
            ? 'בוחרים את האתרים להיום ומסדרים את הסדר. במסך הבית יופיע כל פעם האתר הבא לתיעוד.'
            : 'בונים מראש את האתרים והסדר ליום הזה. ביום עצמו הסבב יופיע כסדר העבודה במסך הבית.'
        }
        back="/field"
      />
      {picker}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="סדר הביקורים"
          actions={
            pending.length > 0 && (
              <>
                {pending.length > 1 && (
                  <>
                    <Button size="sm" variant="secondary" icon={<ArrowDownNarrowWide className="size-4" />} onClick={() => byRoute(false)}>
                      לפי סדר המסלול
                    </Button>
                    <Button size="sm" variant="secondary" icon={<ArrowUpNarrowWide className="size-4" />} onClick={() => byRoute(true)}>
                      סדר הפוך
                    </Button>
                  </>
                )}
                <Button size="sm" variant="neutral" onClick={() => setPending([])}>
                  הסרת כולם
                </Button>
              </>
            )
          }
        >
          <p className="mb-3 text-sm text-muted">
            {completed.length + pending.length === 0
              ? 'עדיין לא נבחרו אתרים'
              : `${completed.length + pending.length} אתרים · ${completed.length} תועדו · ${pending.length} נותרו`}
          </p>
          <ol className="space-y-2">
            {completed.map((s, i) => (
              <li key={s.visit_id} className="flex items-center gap-3 rounded-lg bg-green-50 px-3 py-2.5 text-green-900">
                <span className="w-6 text-center font-bold">{i + 1}</span>
                <CheckCircle2 className="size-4" aria-hidden />
                <span className="flex-1 font-semibold">{s.site.name}</span>
                <span className="text-xs">תועד</span>
              </li>
            ))}
          </ol>
          {pending.length > 1 && <p className="mb-2 mt-3 text-xs text-muted">אפשר לגרור אתר (לחיצה ארוכה על הידית) או להזיז עם החצים.</p>}
          <SortableList
            items={pending}
            itemKey={(p) => p.siteId}
            itemLabel={(p) => p.name}
            firstNumber={completed.length + 1}
            onReorder={setPending}
            render={(p) => (
              <>
                <span className="block truncate font-semibold">{p.name}</span>
                <span className="text-xs text-muted">{p.devices} מכשירים</span>
              </>
            )}
            actions={(p) => (
              <button type="button" aria-label={`הסרת ${p.name}`} onClick={() => remove(p.siteId)} className="rounded p-2 text-red-700 hover:bg-red-50">
                <X className="size-4" />
              </button>
            )}
          />
          <Button size="lg" className="mt-4 w-full" loading={save.isPending} onClick={() => save.mutate()}>
            {isToday ? 'שמירת סדר העבודה' : `שמירת הסבב ל${formatDay(order.date)}`}
          </Button>
        </Card>
        <Card
          title="הוספת אתרים"
          actions={
            available.length > 0 && (
              <>
                {dueAvailable.length > 0 && (
                  <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => dueAvailable.forEach(add)}>
                    האתרים שבתורם ({dueAvailable.length})
                  </Button>
                )}
                <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => available.forEach(add)}>
                  {search.trim() ? `הוספת המוצגים (${available.length})` : 'הוספת כל האתרים'}
                </Button>
              </>
            )
          }
        >
          <RouteButtons sites={(sites.data ?? []).filter((s) => !taken.has(s.id))} onAdd={(list) => list.forEach(add)} onEdit={() => setEditingRoutes(true)} />
          <SiteSearchBox
            value={search}
            onChange={setSearch}
            options={(sites.data ?? [])
              .filter((s) => !taken.has(s.id))
              .map((s) => ({ id: s.id, name: s.name, address: s.address }))}
            onPick={(option) => {
              const site = sites.data?.find((s) => s.id === option.id)
              if (site) add(site)
              setSearch('')
            }}
            placeholder="חיפוש או בחירת אתר להוספה"
          />
          {sites.isPending ? (
            <Spinner />
          ) : (
            <div className="mt-3 max-h-[520px] overflow-y-auto rounded-lg border border-line">
              {available.length === 0 && <p className="p-4 text-center text-sm text-muted">אין אתרים נוספים</p>}
              {/* Grouped by city, in route order */}
              {byCity(available).map(([city, list]) => (
                <section key={city}>
                  <h3 className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-page px-3 py-1.5 text-sm font-bold">
                    {city}
                    <button
                      type="button"
                      onClick={() => list.forEach(add)}
                      className="rounded px-2 py-0.5 text-xs font-semibold text-accent hover:bg-chip"
                    >
                      הוספת כל {city}
                    </button>
                  </h3>
                  <ul className="divide-y divide-line">
                    {list.map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => add(s)} className="flex w-full items-center gap-3 px-3 py-2.5 text-right hover:bg-chip/50">
                          <Plus className="size-4 shrink-0 text-accent" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold">{s.name}</span>
                            <span className="block truncate text-xs text-muted">{s.address}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
                            {s.due_count > 0 ? (
                              <Badge tone="amber">
                                {s.due_count} מתוך {s.active_device_count} בתורם
                              </Badge>
                            ) : (
                              <span className="text-muted">{s.active_device_count} מכשירים</span>
                            )}
                            {s.overdue_count > 0 && <Badge tone="red">{s.overdue_count} באיחור</Badge>}
                            <OpenFaultsBadge count={s.open_faults} />
                            {(s.planned_days ?? [])
                              .filter((d) => d !== order.date)
                              .map((d) => (
                                <Badge key={d} tone="blue">
                                  מתוכנן {d === todayIso() ? 'להיום' : `ל-${formatDate(d).slice(0, 5)}`}
                                </Badge>
                              ))}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  )
}
