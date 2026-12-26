import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router'
import { useMe } from '../../auth/auth'
import { ScentTag, ServiceCountdown, SeverityBadge, isDueNow } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { Ltr, PageHeader } from '../../components/layout'
import { FaultHistory } from '../../components/FaultHistory'
import { FaultPartPicker, useFaultParts } from '../../components/FaultPartPicker'
import { SiteArrival } from '../../components/SiteArrival'
import { PhotoPicker } from '../../components/photos'
import { Alert, Button, Card, SelectInput, Spinner, TextArea, TextInput, cx } from '../../components/ui'
import { SiteCombobox } from '../../components/SiteCombobox'
import { api, errorMessage } from '../../lib/api'
import { submitVisit } from '../../lib/offline/visits'
import { markStopDocumentedLocally } from '../../lib/offline/workOrder'
import { addDays, formatDate, formatDateTime, todayIso } from '../../lib/format'
import { ladderLabel, options, serviceIntervalLabel, severityLabel } from '../../lib/labels'
import { useSiteOptions } from '../../lib/queries'
import type { FaultSeverity, SiteDevices, StopDevice, VisitFault, VisitResult, WorkOrder } from '../../lib/types'

interface Treatment {
  treated: boolean
  notes: string
  photoId: string | null
}

interface Resolution {
  handled: boolean
  resolution: string
}

interface PendingFault {
  key: number
  deviceId: number | null
  severity: FaultSeverity
  description: string
  photoId: string | null
  partIds: number[]
  /** Found and handled on the spot: saved as handled, not left open */
  handled: boolean
  resolution: string
}

const EMPTY_FAULT: Omit<PendingFault, 'key'> = {
  deviceId: null,
  severity: 'medium',
  description: '',
  photoId: null,
  partIds: [],
  handled: false,
  resolution: '',
}

/** Documents a visit: each device marked treated (notes / photo as needed), any faults found,
 *  and which of the site's open faults were handled. */
export default function VisitReportPage() {
  const { visitId } = useParams()
  const plannedId = visitId ? Number(visitId) : null
  const order = useQuery({ queryKey: ['work-order'], queryFn: () => api.get<WorkOrder>('/work-order'), enabled: plannedId !== null })
  const sites = useSiteOptions()

  if (plannedId !== null) {
    if (order.isPending) return <Spinner />
    if (!order.data) return <Alert>{errorMessage(order.error)}</Alert>
    const stop = order.data.stops.find((s) => s.visit_id === plannedId && s.status === 'planned')
    if (!stop) return <Alert>העצירה לא נמצאה בסדר העבודה של היום, או שכבר תועדה.</Alert>
    // A work-order stop is documented for its own site only
    return <VisitForm key={stop.site.id} siteId={stop.site.id} siteName={stop.site.name} plannedVisitId={plannedId} />
  }
  return <UnplannedVisit sites={sites.data} loading={sites.isPending} />
}

/** Where the visit screen returns to: the technician's or the operations manager's home. */
const useHome = () => (useLocation().pathname.startsWith('/ops') ? '/ops' : '/field')

function UnplannedVisit({ sites, loading }: { sites: { id: number; name: string }[] | undefined; loading: boolean }) {
  const [siteId, setSiteId] = useState<number | null>(null)
  const home = useHome()
  if (loading) return <Spinner />
  return (
    <>
      <PageHeader title="תיעוד ביקור" subtitle="סימון המכשירים שטופלו בביקור, עם הערות ותמונה של מצב המכשיר לפי הצורך." back={home} />
      <Card className="mb-5">
        <SiteCombobox
          label="אתר"
          options={sites ?? []}
          value={siteId}
          onChange={setSiteId}
          placeholder={sites?.length ? 'הקלדה או בחירה מהרשימה' : 'אין אתרים פעילים במערכת.'}
        />
      </Card>
      {siteId && <VisitForm key={siteId} siteId={siteId} plannedVisitId={null} embedded />}
    </>
  )
}

function VisitForm({
  siteId,
  siteName,
  plannedVisitId,
  embedded = false,
}: {
  siteId: number
  siteName?: string
  plannedVisitId: number | null
  embedded?: boolean
}) {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const home = useHome()
  const queryClient = useQueryClient()
  const { alert } = useFeedback()
  const site = useQuery({
    queryKey: ['visit-devices', siteId],
    queryFn: () => api.get<SiteDevices>(`/sites/${siteId}/devices-for-visit`),
  })
  const [notes, setNotes] = useState('')
  // The manager may document a visit that was not reported on its day
  const [visitDate, setVisitDate] = useState(todayIso())
  const [treatments, setTreatments] = useState<Record<number, Treatment>>({})
  const [faults, setFaults] = useState<PendingFault[]>([])
  const [resolutions, setResolutions] = useState<Record<number, Resolution>>({})
  const [draft, setDraft] = useState<Omit<PendingFault, 'key'>>(EMPTY_FAULT)
  const faultParts = useFaultParts()
  const partName = new Map((faultParts.data ?? []).map((p) => [p.id, p.name]))
  const [error, setError] = useState<string | null>(null)

  const devices = useMemo(() => site.data?.devices ?? [], [site.data])
  const byId = useMemo(() => new Map(devices.map((d) => [d.id, d])), [devices])
  // Devices treated recently (every 2nd/3rd round, or treated this round) are not offered by default
  const dueDevices = devices.filter((d) => isDueNow(d.rounds_until_service))
  const notDueDevices = devices.filter((d) => !isDueNow(d.rounds_until_service))
  const t = (id: number): Treatment => treatments[id] ?? { treated: false, notes: '', photoId: null }
  const setT = (id: number, patch: Partial<Treatment>) => setTreatments((all) => ({ ...all, [id]: { ...t(id), ...patch } }))
  const renderDevice = (d: StopDevice) => (
    <DeviceRow
      key={d.id}
      device={d}
      value={t(d.id)}
      onChange={(patch) => setT(d.id, patch)}
      faultCount={faults.filter((f) => f.deviceId === d.id).length}
      onReportFault={() => {
        setDraft((x) => ({ ...x, deviceId: d.id }))
        document.getElementById('fault-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }}
    />
  )
  const openFaults = useMemo(() => site.data?.open_faults ?? [], [site.data])
  const r = (id: number): Resolution => resolutions[id] ?? { handled: false, resolution: '' }
  const setR = (id: number, patch: Partial<Resolution>) => setResolutions((all) => ({ ...all, [id]: { ...r(id), ...patch } }))

  const addFault = () => {
    if (!draft.description.trim()) return setError('יש להזין תיאור של התקלה.')
    setFaults((f) => [
      ...f,
      { ...draft, description: draft.description.trim(), resolution: draft.handled ? draft.resolution.trim() : '', key: Date.now() },
    ])
    setDraft(EMPTY_FAULT)
    setError(null)
  }

  const save = useMutation({
    // Sent now, or kept on the phone and sent automatically when there is no connection
    mutationFn: () =>
      submitVisit(
        {
        site_id: siteId,
        planned_visit_id: plannedVisitId,
        ...(visitDate !== todayIso() && { visit_date: visitDate }),
        notes,
        treatments: devices
          .filter((d) => t(d.id).treated)
          .map((d) => ({ device_id: d.id, notes: t(d.id).notes, photo_id: t(d.id).photoId })),
        faults: faults.map((f) => ({
          device_id: f.deviceId,
          severity: f.severity,
          description: f.description,
          photo_id: f.photoId,
          part_ids: f.partIds,
          handled: f.handled,
          resolution: f.resolution,
        })),
        resolved_faults: openFaults
          .filter((f) => r(f.id).handled)
          .map((f) => ({ fault_id: f.id, resolution: r(f.id).resolution })),
        },
        { employeeId: me!.id, siteName: siteName ?? site.data?.site.name ?? '' },
      ),
    onSuccess: async (outcome) => {
      if (outcome.status === 'queued') {
        if (plannedVisitId !== null) markStopDocumentedLocally(queryClient, plannedVisitId)
        await alert({
          title: 'נשמר בטלפון',
          message: 'אין חיבור לשרת כרגע. הביקור נשמר בטלפון ויישלח אוטומטית כשתחזור הקליטה.\nאפשר להמשיך לאתר הבא.',
          tone: 'warning',
        })
        navigate(home)
        return
      }
      const result = outcome.result
      await Promise.all(
        [['work-order'], ['dashboard'], ['visits'], ['visit-devices'], ['faults']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      await alert({ title: 'הביקור תועד', message: describe(result), tone: 'success' })
      navigate(home)
    },
    onError: (e) => setError(errorMessage(e)),
  })

  const submit = () => {
    // A fault typed but not added would otherwise be lost silently
    if (draft.description.trim()) return setError('הוקלד תיאור תקלה שלא נוסף. יש ללחוץ "הוספת התקלה" או למחוק את התיאור.')
    const treatedCount = devices.filter((d) => t(d.id).treated).length
    const handledCount = openFaults.filter((f) => r(f.id).handled).length
    if (treatedCount === 0 && faults.length === 0 && handledCount === 0)
      return setError('יש לסמן "טופל" לפחות במכשיר אחד, או לדווח על תקלה.')
    // What was done is saved only for a fault marked handled
    if (openFaults.some((f) => !r(f.id).handled && r(f.id).resolution.trim()))
      return setError('הוקלד מה נעשה בתקלה שלא סומנה כ"טופלה". יש לסמן אותה כ"טופלה" או למחוק את הטקסט.')
    // Notes and photos are saved on the device's treatment record
    const orphaned = devices.filter((d) => !t(d.id).treated && (t(d.id).notes.trim() || t(d.id).photoId))
    if (orphaned.length)
      return setError(
        `יש מכשירים עם הערה או תמונה שלא סומנו כ"טופל": ${orphaned.map((d) => d.serial_number).join(', ')}. יש לסמן אותם כ"טופל" או למחוק את ההערה והתמונה.`,
      )
    setError(null)
    save.mutate()
  }

  if (site.isPending) return <Spinner />
  if (!site.data) return <Alert>{errorMessage(site.error)}</Alert>

  return (
    <>
      {!embedded && (
        <PageHeader
          title={`תיעוד ביקור - ${siteName ?? site.data.site.name}`}
          subtitle="סימון המכשירים שטופלו בביקור, עם הערות ותמונה של מצב המכשיר לפי הצורך."
          back={home}
        />
      )}
      <div className="space-y-5 pb-24">
        <Card title="הגעה לאתר">
          <p className="-mt-1 mb-3 text-sm text-muted">{site.data.site.address}</p>
          <SiteArrival site={site.data.site} devices={devices} />
        </Card>

        {/* The technician's screen is kept short: no visit details / visit notes box */}
        {home === '/ops' && (
          <Card title="פרטי הביקור">
            <p className="mb-3 text-sm text-muted">מתעד/ת: {me?.full_name}</p>
            {plannedVisitId === null && (
              <TextInput
                type="date"
                label="תאריך הביקור"
                hint={visitDate === todayIso() ? 'ביקור שלא דווח בזמן - אפשר לבחור את היום שבו הוא היה.' : `הביקור יתועד ל-${formatDate(visitDate)}.`}
                className="mb-3 max-w-xs"
                value={visitDate}
                min={addDays(todayIso(), -365)}
                max={todayIso()}
                onChange={(e) => setVisitDate(e.target.value || todayIso())}
              />
            )}
            <TextArea label="הערות לביקור (רשות)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
          </Card>
        )}

        <FaultHistory faults={site.data.fault_history} />

        {openFaults.length > 0 && (
          <Card title={`תקלות פתוחות באתר (${openFaults.length})`}>
            <p className="-mt-1 mb-3 text-sm text-muted">יש ללחוץ "טופלה" בכל תקלה שטופלה בביקור זה. אפשר לכתוב מה נעשה.</p>
            <ul className="space-y-3">
              {openFaults.map((f) => (
                <OpenFaultRow key={f.id} fault={f} value={r(f.id)} onChange={(patch) => setR(f.id, patch)} />
              ))}
            </ul>
          </Card>
        )}

        <Card
          title={dueDevices.length === devices.length ? 'מכשירים באתר' : `מכשירים בתורם (${dueDevices.length} מתוך ${devices.length})`}
          actions={
            dueDevices.length > 1 &&
            (dueDevices.every((d) => t(d.id).treated) ? (
              <Button size="sm" variant="neutral" onClick={() => dueDevices.forEach((d) => setT(d.id, { treated: false }))}>
                ביטול הסימון
              </Button>
            ) : (
              <Button size="sm" variant="secondary" icon={<Check className="size-4" />} onClick={() => dueDevices.forEach((d) => setT(d.id, { treated: true }))}>
                {dueDevices.length === devices.length ? 'סימון כולם כטופלו' : 'סימון כל שבתורם כטופלו'}
              </Button>
            ))
          }
        >
          <p className="-mt-1 mb-3 text-sm text-muted">יש ללחוץ "טופל" בכל מכשיר שטופל. הערות ותמונה - רק במידת הצורך.</p>
          {devices.length === 0 ? (
            <p className="text-sm text-muted">אין מכשירים פעילים באתר זה.</p>
          ) : (
            <>
            {dueDevices.length === 0 && <p className="mb-3 text-sm text-muted">אין באתר מכשירים בתורם בסבב הזה.</p>}
            <ul className="space-y-3">
              {dueDevices.map(renderDevice)}
            </ul>
            {notDueDevices.length > 0 && (
              <details className="mt-4 rounded-lg border border-dashed border-line" open={notDueDevices.some((d) => t(d.id).treated)}>
                <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-muted">
                  לא בתורם בסבב הזה ({notDueDevices.length}) - טופלו לאחרונה, לפי תדירות הטיפול שלהם
                </summary>
                <ul className="space-y-3 p-3 pt-1">
                  {notDueDevices.map(renderDevice)}
                </ul>
              </details>
            )}
            </>
          )}
        </Card>

        <Card title={`תקלות שדווחו בביקור (${faults.length})`}>
          <p className="-mt-1 mb-3 text-sm text-muted">
            אפשר לדווח כמה תקלות - לכל מכשיר בנפרד או לאתר כולו. הן נשמרות יחד עם הביקור.
          </p>
          {faults.length > 0 && (
            <ul className="mb-4 space-y-2">
              {faults.map((f) => (
                <li key={f.key} className="flex items-start gap-2 rounded-lg border border-line p-2.5 text-sm">
                  <SeverityBadge severity={f.severity} />
                  <span className="min-w-0 flex-1">
                    <span className="text-muted">{f.deviceId ? <Ltr>{byId.get(f.deviceId)?.serial_number}</Ltr> : 'כללי'}: </span>
                    {f.partIds.length > 0 && <span className="font-semibold">{f.partIds.map((id) => partName.get(id)).filter(Boolean).join(', ')} · </span>}
                    {f.description}
                    {f.photoId && <span className="text-muted"> (עם תמונה)</span>}
                    {f.handled ? (
                      <span className="mt-1 block font-semibold text-green-800">
                        טופלה במקום{f.resolution && <span className="font-normal"> · {f.resolution}</span>}
                      </span>
                    ) : (
                      <span className="mt-1 block font-semibold text-red-700">תישאר פתוחה עד שתטופל</span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label="הסרת התקלה"
                    onClick={() => setFaults((all) => all.filter((x) => x.key !== f.key))}
                    className="rounded p-1 text-muted hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div id="fault-form" className="grid gap-3 rounded-lg bg-page p-3 sm:grid-cols-2">
            <SelectInput
              label="מכשיר"
              value={draft.deviceId ?? ''}
              onChange={(e) => setDraft((x) => ({ ...x, deviceId: e.target.value ? Number(e.target.value) : null }))}
              options={devices.map((d) => ({ value: d.id, label: `${d.serial_number}${d.location ? ` · ${d.location}` : ''}` }))}
              placeholder="כללי - האתר"
            />
            <SelectInput
              label="חומרה"
              value={draft.severity}
              onChange={(e) => setDraft((x) => ({ ...x, severity: e.target.value as FaultSeverity }))}
              options={options(severityLabel)}
            />
            <div className="sm:col-span-2">
              <FaultPartPicker value={draft.partIds} onChange={(partIds) => setDraft((x) => ({ ...x, partIds }))} />
            </div>
            <TextArea
              label="תיאור התקלה"
              className="sm:col-span-2"
              value={draft.description}
              onChange={(e) => setDraft((x) => ({ ...x, description: e.target.value }))}
              maxLength={2000}
            />
            <div className="space-y-2 sm:col-span-2">
              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  className="size-5 accent-green-700"
                  checked={draft.handled}
                  onChange={(e) => setDraft((x) => ({ ...x, handled: e.target.checked }))}
                />
                טופלה במקום
              </label>
              {draft.handled ? (
                <input
                  value={draft.resolution}
                  onChange={(e) => setDraft((x) => ({ ...x, resolution: e.target.value }))}
                  placeholder="מה נעשה (רשות)"
                  aria-label="מה נעשה בתקלה"
                  maxLength={2000}
                  className="h-10 w-full rounded-lg border border-line bg-card px-3 text-sm"
                />
              ) : (
                <p className="text-xs text-muted">לא מסומן: התקלה תישאר פתוחה, ותופיע בביקור הבא באתר עד שיסמנו שטופלה.</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
              <PhotoPicker value={draft.photoId} onChange={(photoId) => setDraft((x) => ({ ...x, photoId }))} compact />
              <Button variant="secondary" size="sm" icon={<Plus className="size-4" />} onClick={addFault}>
                {faults.length === 0 ? 'הוספת התקלה' : 'הוספת תקלה נוספת'}
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card/95 p-3 backdrop-blur">
        <div className="mx-auto max-w-6xl space-y-2">
          {error && <Alert>{error}</Alert>}
          <Button size="lg" className="w-full sm:w-auto sm:min-w-64" loading={save.isPending} onClick={submit}>
            שמירת הביקור
          </Button>
        </div>
      </div>
    </>
  )
}

function DeviceRow({
  device,
  value,
  onChange,
  faultCount,
  onReportFault,
}: {
  device: StopDevice
  value: Treatment
  onChange: (patch: Partial<Treatment>) => void
  faultCount: number
  onReportFault: () => void
}) {
  return (
    <li className={cx('rounded-lg border p-3 transition', value.treated ? 'border-green-300 bg-green-50/50' : 'border-line')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="mb-1.5">
            <ScentTag scent={device.scent} />
          </div>
          <div className="font-semibold">
            מספר סידורי <Ltr>{device.serial_number}</Ltr>
          </div>
          <div className="text-sm text-muted">
            {[device.location, `סולם ${ladderLabel[device.ladder_required]}`].filter(Boolean).join(' · ')}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted">
            טיפול {serviceIntervalLabel[device.service_interval_rounds]}
            <ServiceCountdown rounds={device.rounds_until_service} date={device.next_service_date} />
          </div>
        </div>
        <Button
          variant={value.treated ? 'primary' : 'neutral'}
          className={cx('min-w-28', value.treated && 'bg-green-700 hover:bg-green-800')}
          aria-pressed={value.treated}
          icon={value.treated ? <Check className="size-4" /> : undefined}
          onClick={() => onChange({ treated: !value.treated })}
        >
          טופל
        </Button>
      </div>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          value={value.notes}
          onChange={(e) => onChange({ notes: e.target.value })}
          placeholder="הערות (רשות)"
          aria-label={`הערות למכשיר ${device.serial_number}`}
          maxLength={2000}
          className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-field px-3 text-[16px]"
        />
        <div className="flex items-center gap-2">
          <PhotoPicker value={value.photoId} onChange={(photoId) => onChange({ photoId })} compact />
          <Button size="sm" variant="ghost" onClick={onReportFault}>
            {faultCount === 0 ? 'דיווח תקלה' : `+ עוד תקלה (${faultCount})`}
          </Button>
        </div>
      </div>
    </li>
  )
}

function OpenFaultRow({
  fault,
  value,
  onChange,
}: {
  fault: VisitFault
  value: Resolution
  onChange: (patch: Partial<Resolution>) => void
}) {
  return (
    <li className={cx('rounded-lg border p-3 transition', value.handled ? 'border-green-300 bg-green-50/50' : 'border-line')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={fault.severity} />
            <span className="text-sm text-muted">{fault.device_serial ? <Ltr>{fault.device_serial}</Ltr> : 'כללי - האתר'}</span>
          </div>
          <p className="mt-1">
                {fault.parts.length > 0 && <span className="font-semibold">{fault.parts.join(', ')} · </span>}
                {fault.description}
              </p>
          <p className="text-xs text-muted">
            {fault.reporter_type === 'customer' ? 'דיווח לקוח' : 'דווחה'} {formatDateTime(fault.reported_at)}
            {fault.reported_by && ` · ${fault.reporter_type === 'customer' ? `נרשמה ע"י ${fault.reported_by}` : fault.reported_by}`}
          </p>
        </div>
        <Button
          variant={value.handled ? 'primary' : 'neutral'}
          className={cx('min-w-28', value.handled && 'bg-green-700 hover:bg-green-800')}
          aria-pressed={value.handled}
          icon={value.handled ? <Check className="size-4" /> : undefined}
          onClick={() => onChange({ handled: !value.handled })}
        >
          טופלה
        </Button>
      </div>
      <input
        value={value.resolution}
        onChange={(e) => onChange({ resolution: e.target.value })}
        placeholder="מה נעשה (רשות)"
        aria-label={`מה נעשה בתקלה: ${fault.description}`}
        maxLength={2000}
        className="mt-3 h-10 w-full rounded-lg border border-line bg-field px-3 text-[16px]"
      />
    </li>
  )
}

function describe(r: VisitResult): string {
  const lines = [
    'הביקור נשמר.',
    r.treated_count === 0 ? 'לא טופלו מכשירים.' : r.treated_count === 1 ? 'טופל מכשיר אחד.' : `טופלו ${r.treated_count} מכשירים.`,
  ]
  if (r.fault_count > 0) lines.push(r.fault_count === 1 ? 'דווחה תקלה אחת.' : `דווחו ${r.fault_count} תקלות.`)
  if (r.resolved_fault_count > 0)
    lines.push(r.resolved_fault_count === 1 ? 'תקלה אחת סומנה כטופלה.' : `${r.resolved_fault_count} תקלות סומנו כטופלו.`)
  if (r.email) {
    if (!r.email.configured) lines.push('', 'לא נשלח מייל עדכון לאתר: חשבון המייל של המערכת עדיין לא הוגדר.')
    else {
      if (r.email.sent.length) lines.push('', `נשלח מייל עדכון על הביקור אל: ${r.email.sent.join(', ')}`)
      if (r.email.failures.length) lines.push('', `שליחת המייל נכשלה עבור:\n${r.email.failures.join('\n')}`)
    }
  }
  if (r.from_work_order) lines.push('', r.next_site ? `האתר הבא: ${r.next_site}` : 'סיימת את כל האתרים בסדר העבודה להיום.')
  return lines.join('\n')
}
