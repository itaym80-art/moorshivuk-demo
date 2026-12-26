import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { EquipmentList } from '../../components/EquipmentList'
import { ScentTag, ServiceCountdown, roundsLabel } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { Ltr, PageHeader } from '../../components/layout'
import { Alert, Badge, Button, Card, SearchInput, SelectInput, Spinner, TextArea, TextInput, cx } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatNumber, todayIso } from '../../lib/format'
import { useSiteOptions, useTechnicians } from '../../lib/queries'
import type { RoundDetail, RoundPreview, SiteDue } from '../../lib/types'

/**
 * New round: the sites with devices due (by each device's treatment frequency) start out chosen,
 * so none is missed. New sites whose devices were never treated are listed apart and not chosen
 * by themselves - the manager adds them. What to load counts only the due devices. Approving the
 * round puts its sites on the technician's work order for the date.
 */
export default function NewRoundPage() {
  const { id } = useParams()
  const round = useQuery({
    queryKey: ['rounds', Number(id)],
    queryFn: () => api.get<RoundDetail>(`/rounds/${id}`),
    enabled: id !== undefined,
  })
  if (id === undefined) return <RoundForm round={null} />
  if (round.isPending) return <Spinner />
  if (round.isError) return <Alert>{errorMessage(round.error)}</Alert>
  if (round.data.status !== 'pending_review') return <Alert>הסבב כבר אושר ולא ניתן לערוך אותו.</Alert>
  return <RoundForm key={round.data.id} round={round.data} />
}

/** New round, or editing one that awaits approval (date, technician, sites, notes). */
function RoundForm({ round }: { round: RoundDetail | null }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { alert } = useFeedback()
  const sites = useSiteOptions()
  const technicians = useTechnicians()
  // Every active site with devices, each saying what is due there (or when its turn comes)
  const schedule = useQuery({
    queryKey: ['rounds', 'due', 'all'],
    queryFn: () => api.get<SiteDue[]>('/rounds/due?include_not_due=true'),
  })
  const [date, setDate] = useState(round?.service_date ?? todayIso())
  const [pickedTechnician, setTechnicianId] = useState<string | null>(round ? String(round.technician?.id ?? '') : null)
  const [notes, setNotes] = useState(round?.notes ?? '')
  const [search, setSearch] = useState('')
  // A new round: null until the manager changes the selection, until then every site with devices due
  const [picked, setChosen] = useState<Set<number> | null>(round ? new Set(round.sites.map((s) => s.id)) : null)

  const dueBySite = useMemo(() => new Map((schedule.data ?? []).map((s) => [s.site.id, s])), [schedule.data])
  const activeTechs = useMemo(() => (technicians.data ?? []).filter((t) => t.is_active), [technicians.data])

  // Due by the schedule (a device treated before whose turn came), vs. only never-treated devices (a new site)
  const dueSites = useMemo(() => (schedule.data ?? []).filter((s) => siteKind(s) === 'due'), [schedule.data])
  const dueIds = useMemo(() => new Set(dueSites.map((s) => s.site.id)), [dueSites])
  const chosen = picked ?? dueIds
  // The only technician is the default
  const technicianId = pickedTechnician ?? (activeTechs.length === 1 ? String(activeTechs[0].id) : '')

  const chosenIds = useMemo(() => [...chosen].sort((a, b) => a - b), [chosen])
  const preview = useQuery({
    queryKey: ['rounds', 'preview', chosenIds],
    queryFn: () => api.post<RoundPreview>('/rounds/preview', { site_ids: chosenIds }),
    placeholderData: (prev) => prev,
  })

  const create = useMutation({
    mutationFn: () => {
      const body = {
        service_date: date,
        site_ids: chosenIds,
        technician_id: technicianId ? Number(technicianId) : null,
        notes,
      }
      return round ? api.put<RoundDetail>(`/rounds/${round.id}`, body) : api.post<RoundDetail>('/rounds', body)
    },
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ['rounds'] })
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      if (round) {
        await alert({
          title: 'הסבב עודכן',
          message: `סבב #${r.id}: ${r.site_count} אתרים, ${formatNumber(r.total_recommended)} ליטר.
הכמויות המומלצות חושבו מחדש לפי האתרים.`,
          tone: 'success',
        })
        navigate('/ops/rounds')
        return
      }
      await alert({
        title: 'הסבב נוצר',
        message:
          `הסבב נוצר: ${r.site_count} אתרים, ${formatNumber(r.total_recommended)} ליטר.\nההמלצה ממתינה לאישור במסך המלצות ההעמסה.` +
          (r.technician ? `\nעם האישור, האתרים ייכנסו לסדר העבודה של ${r.technician.name} ל-${formatDate(r.service_date)}.` : ''),
        tone: 'success',
      })
      navigate('/ops/rounds')
    },
    onError: (error) => void alert({ title: round ? 'שמירת הסבב נכשלה' : 'יצירת הסבב נכשלה', message: errorMessage(error), tone: 'error' }),
  })

  const term = search.trim()
  const shown = (sites.data ?? []).filter((s) => !term || s.name.includes(term) || s.address.includes(term))
  const toggle = (id: number) =>
    setChosen((prev) => {
      const next = new Set(prev ?? dueIds)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const p = preview.data
  const overdueTotal = dueSites.reduce((n, s) => n + s.overdue_count, 0)
  const missedDue = dueSites.filter((s) => !chosen.has(s.site.id))

  return (
    <>
      <PageHeader
        title={round ? `עריכת סבב #${round.id}` : 'סבב חדש לפי אתרים'}
        subtitle={round ? 'שינוי התאריך, הטכנאי או האתרים. הכמויות המומלצות יחושבו מחדש לפי האתרים שנבחרו.' : "האתרים שיש בהם מכשירים בתורם לטיפול (לפי תדירות הטיפול של כל מכשיר - כל סבב, כל 2 או כל 3) מסומנים מראש. אתרים חדשים שטרם טופלו לא נבחרים מעצמם - מסמנים אותם ידנית. הכמות להעמסה: ליטר לכל מכשיר שבתורו, לפי הריח שלו."}
        back="/ops/rounds"
      />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Card title="פרטי הסבב">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextInput label="תאריך" type="date" min={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
              <SelectInput
                label="טכנאי"
                value={technicianId}
                onChange={(e) => setTechnicianId(e.target.value)}
                options={activeTechs.map((t) => ({ value: t.id, label: t.full_name }))}
                placeholder="ללא - בלי סדר עבודה אוטומטי"
                hint="עם אישור הסבב, האתרים ייכנסו לסדר העבודה שלו לתאריך (ניתן לערוך)"
              />
              <TextArea
                label="הערות"
                className="sm:col-span-2"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={2000}
              />
            </div>
          </Card>
          <Card
            title="אתרים בסבב"
            actions={
              <>
                <Button size="sm" variant="secondary" onClick={() => setChosen(new Set(dueIds))}>
                  האתרים שבתורם
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setChosen((prev) => new Set([...(prev ?? dueIds), ...shown.map((s) => s.id)]))}>
                  {term ? `סימון המוצגים (${shown.length})` : 'סימון כל האתרים'}
                </Button>
                <Button size="sm" variant="neutral" onClick={() => setChosen(new Set())}>
                  ניקוי בחירה
                </Button>
              </>
            }
          >
            {schedule.data && (
              <p className="mb-3 text-sm">
                {dueSites.length === 0
                  ? 'אין כרגע מכשירים שבתורם לטיפול.'
                  : `${dueSites.length} אתרים עם מכשירים בתורם${overdueTotal ? ` · ${overdueTotal} מכשירים באיחור` : ''}`}
              </p>
            )}
            {missedDue.length > 0 && (
              <p className="mb-3 rounded-lg bg-amber-50 p-2.5 text-sm text-amber-900">
                לא נבחרו אתרים עם מכשירים בתורם: {missedDue.map((s) => s.site.name).join(', ')}
              </p>
            )}
            <SearchInput value={search} onChange={setSearch} placeholder="חיפוש אתר" />
            <p className="my-2 text-sm text-muted">
              {chosen.size === 0 ? 'לא נבחרו אתרים' : `נבחרו ${chosen.size} אתרים${p ? ` · ${p.device_count} מכשירים בתורם` : ''}`}
            </p>
            {sites.isPending || schedule.isPending ? (
              <Spinner />
            ) : (
              <ul className="max-h-[480px] divide-y divide-line overflow-y-auto rounded-lg border border-line">
                {shown.map((s) => {
                  const d = dueBySite.get(s.id)
                  return (
                    <li key={s.id}>
                      <label className={cx('flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-chip/50', chosen.has(s.id) && 'bg-chip')}>
                        <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={chosen.has(s.id)} onChange={() => toggle(s.id)} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">{s.name}</span>
                          <span className="block truncate text-xs text-muted">{s.address}</span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
                          <SiteTurn site={d} deviceCount={s.active_device_count} />
                          {d && d.overdue_count > 0 && <Badge tone="red">{d.overdue_count} באיחור</Badge>}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>
        </div>
        <Card title="מה להעמיס">
          {chosen.size === 0 || !p ? (
            <p className="text-sm text-muted">בחרו אתרים כדי לראות כמה ריח להביא</p>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-right text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="py-2">ריח</th>
                      <th className="py-2">מכשירים בתורם</th>
                      <th className="py-2">אתרים</th>
                      <th className="py-2">להבאה</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {p.needs.map((n) => (
                      <tr key={n.material.id}>
                        <td className="py-2">
                          <ScentTag scent={n.material.name} size="sm" />
                        </td>
                        <td className="py-2">{n.device_count}</td>
                        <td className="py-2">{n.site_count}</td>
                        <td className="py-2">{formatNumber(n.liters)} ליטר</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="font-bold">סה"כ להביא: {formatNumber(p.total_liters)} ליטר</p>
              <EquipmentList equipment={p.equipment} />
              <DueDevices sites={p.sites} />
              <Button size="lg" className="w-full" loading={create.isPending} onClick={() => create.mutate()}>
                {round ? 'שמירת השינויים' : 'יצירת המלצת העמסה'}
              </Button>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}

type SiteKind = 'due' | 'new' | 'later' | 'other'

/** Due by the schedule; or new (its only due devices were never treated); or not due yet. */
function siteKind(site: SiteDue | undefined): SiteKind {
  if (site && !site.in_general_round) return 'other' // someone else's site: added by hand only
  if (!site || site.due_count === 0) return 'later'
  return site.devices.some((d) => d.rounds_until_service !== null) ? 'due' : 'new'
}

function SiteTurn({ site, deviceCount }: { site: SiteDue | undefined; deviceCount: number }) {
  if (!site) return <span className="text-muted">{deviceCount ? `${deviceCount} מכשירים` : 'אין מכשירים'}</span>
  const kind = siteKind(site)
  if (kind === 'due')
    return (
      <Badge tone="amber">
        {site.due_count} מתוך {site.active_count} בתורם
      </Badge>
    )
  if (kind === 'other') return <Badge tone="gray">לא במסלול קבוע</Badge>
  if (kind === 'new')
    return (
      <Badge tone="blue">
        <span title="אתר חדש שהמכשירים בו טרם טופלו - לא נבחר מעצמו">חדש - טרם טופל</span>
      </Badge>
    )
  return (
    <span className="text-muted">
      {site.next_due_in ? `בתורו ${roundsLabel(site.next_due_in)}` : `${site.active_count} מכשירים · אין בתורם`}
    </span>
  )
}

/** The due devices at each chosen site, so the round's list can be checked device by device. */
function DueDevices({ sites }: { sites: SiteDue[] }) {
  if (sites.length === 0) return null
  return (
    <details className="rounded-lg border border-line">
      <summary className="cursor-pointer p-3 font-semibold">המכשירים שבתורם, לפי אתר</summary>
      <ul className="divide-y divide-line border-t border-line text-sm">
        {sites.map((s) => (
          <li key={s.site.id} className="px-3 py-2">
            <div className="font-semibold">
              {s.site.name} <span className="font-normal text-muted">· {s.due_count} מתוך {s.active_count}</span>
            </div>
            {s.devices.length === 0 ? (
              <p className="text-muted">אין מכשירים בתורם באתר זה</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {s.devices.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2">
                    <Ltr>{d.serial_number}</Ltr>
                    {d.location && <span className="text-muted">{d.location}</span>}
                    <ServiceCountdown rounds={d.rounds_until_service} date={d.next_service_date} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}
