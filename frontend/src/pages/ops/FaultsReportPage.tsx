import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Plus, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { SeverityBadge } from '../../components/badges'
import { FaultPartPicker } from '../../components/FaultPartPicker'
import { useFeedback } from '../../components/feedback'
import { KpiChip, Ltr, PageHeader } from '../../components/layout'
import { SiteCombobox } from '../../components/SiteCombobox'
import { Alert, Badge, Button, Card, EmptyState, FilterSelect, SelectInput, Spinner, TextArea, TextInput, cx } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatNumber, todayIso } from '../../lib/format'
import { options, severityLabel } from '../../lib/labels'
import { handledIn, openFor } from '../../lib/faultReport'
import { useSiteOptions } from '../../lib/queries'
import type { FaultRow, FaultSeverity, FaultsReport, SiteDevices } from '../../lib/types'
import { ExportButton, PeriodBar, usePeriod } from './PeriodControls'

const STATUS = [
  { value: '', label: 'הכל' },
  { value: 'open', label: 'פתוחות' },
  { value: 'handled', label: 'טופלו' },
]

/** Invalidated after a fault is opened or handled: everywhere open faults show. */
const FAULT_QUERIES = [['reports'], ['dashboard'], ['work-order'], ['visit-devices'], ['faults']]

/**
 * Faults (D32): the faults reported in the period and every fault still open,
 * how long each was open or took to handle, who handled it and what was done. The manager opens a
 * fault for a site after a customer called, and marks a fault handled.
 */
export default function FaultsReportPage() {
  const { start, end } = usePeriod()
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const setStatus = (v: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (v) next.set('status', v)
        else next.delete('status')
        return next
      },
      { replace: true },
    )
  const [severity, setSeverity] = useState('')
  const [siteId, setSiteId] = useState<number | null>(null)
  const [opening, setOpening] = useState(false)
  const sites = useSiteOptions()

  const report = useQuery({
    queryKey: ['reports', 'faults', start, end],
    queryFn: () => api.get<FaultsReport>('/reports/faults', { start, end }),
    placeholderData: (prev) => prev,
  })
  const data = report.data
  const rows = (data?.faults ?? []).filter(
    (f) =>
      (status === '' || (status === 'open') === f.is_open) &&
      (severity === '' || f.severity === severity) &&
      (siteId === null || f.site.id === siteId),
  )
  const filtered = status !== '' || severity !== '' || siteId !== null

  return (
    <>
      <PageHeader
        title="תקלות"
        subtitle="מה פתוח, מה טופל, תוך כמה זמן ומי טיפל. תקלה שלקוח דיווח עליה נפתחת כאן ונשארת פתוחה עד שמטפלים בה."
        back="/ops"
        actions={
          <>
            <Button icon={<Plus className="size-4" />} onClick={() => setOpening(true)} disabled={opening}>
              פתיחת תקלה
            </Button>
            <ExportButton path="/reports/faults/export" filename="דוח-תקלות" />
          </>
        }
      />

      {opening && <OpenFaultForm onDone={() => setOpening(false)} />}

      <PeriodBar cutoff={data?.cutoff} inProgress={data?.in_progress}>
        <FilterSelect label="סטטוס:" value={status} onChange={setStatus} options={STATUS} />
        <FilterSelect label="חומרה:" value={severity} onChange={setSeverity} options={[{ value: '', label: 'הכל' }, ...options(severityLabel)]} />
        <SiteCombobox inline label="אתר:" emptyLabel="כל האתרים" options={sites.data ?? []} value={siteId} onChange={setSiteId} />
        {filtered && (
          <Button variant="ghost" size="sm" icon={<RotateCcw className="size-4" />} onClick={() => (setStatus(''), setSeverity(''), setSiteId(null))}>
            ניקוי סינון
          </Button>
        )}
      </PeriodBar>

      {report.isPending ? (
        <Spinner />
      ) : report.isError || !data ? (
        <Alert>{errorMessage(report.error)}</Alert>
      ) : (
        <>
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiChip
              value={data.open_count}
              label={data.open_urgent ? `פתוחות עכשיו · ${data.open_urgent} דחופות` : 'פתוחות עכשיו'}
              tone={data.open_count > 0 ? 'urgent' : undefined}
            />
            <KpiChip value={data.stale_count} label={`פתוחות יותר מ-${data.stale_days} ימים`} tone={data.stale_count > 0 ? 'urgent' : undefined} />
            <KpiChip value={data.reported_count} label="דווחו בתקופה" />
            <KpiChip value={data.handled_count} label="טופלו בתקופה" />
            <KpiChip value={data.median_days === null ? '-' : formatNumber(data.median_days)} label="ימים לטיפול (חציון)" />
          </div>
          <p className="mb-4 text-sm text-muted">
            ברשימה: כל התקלות שדווחו בתקופה, וגם כל תקלה שעדיין פתוחה - גם אם דווחה לפני כן. "חוזרת": כמה תקלות באותו מכשיר בתקופה,
            או תקלה שחזרה תוך 30 יום מהטיפול בקודמת.
          </p>

          <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
            <section aria-label="רשימת התקלות">
              <p className="mb-2 text-sm text-muted">{rows.length === 1 ? 'תקלה אחת' : `${rows.length} תקלות`}</p>
              {rows.length === 0 ? (
                <EmptyState>{filtered ? 'אין תקלות התואמות לסינון.' : 'לא דווחו תקלות בתקופה, ואין תקלות פתוחות.'}</EmptyState>
              ) : (
                <ul className="space-y-3">
                  {rows.map((f) => (
                    <FaultCard key={f.id} fault={f} />
                  ))}
                </ul>
              )}
            </section>
            <div className="space-y-5 xl:sticky xl:top-20 xl:self-start">
              <HandlingCard data={data} />
              <PartsCard data={data} />
            </div>
          </div>
        </>
      )}
    </>
  )
}

function FaultCard({ fault: f }: { fault: FaultRow }) {
  const [resolving, setResolving] = useState(false)
  return (
    <li className={cx('rounded-xl border bg-card p-4 shadow-sm', f.is_open ? 'border-red-200' : 'border-line')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{f.site.name}</span>
            <span className="text-sm text-muted">{f.city}</span>
            <span className="text-sm text-muted">· {f.device_serial ? <Ltr>{f.device_serial}</Ltr> : 'כללי - האתר'}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <SeverityBadge severity={f.severity} />
            {f.reporter_type === 'customer' && <Badge tone="purple">דיווח לקוח</Badge>}
            {f.recurring && (
              <Badge tone="amber">{f.came_back ? 'חוזרת - שוב תוך 30 יום' : `חוזרת - ${f.same_place_count} בתקופה`}</Badge>
            )}
          </div>
        </div>
        {f.is_open ? (
          <Badge tone="red">{openFor(f.days_open)}</Badge>
        ) : (
          <Badge tone="green">{f.handled_on_the_spot ? 'טופלה במקום' : `טופלה ${handledIn(f.days_open)}`}</Badge>
        )}
      </div>
      <p className="mt-2 text-sm">
        {f.parts && <span className="font-semibold">{f.parts} · </span>}
        {f.description}
      </p>
      <p className="mt-1 text-xs text-muted">
        {f.reporter_type === 'customer' ? 'נפתחה' : 'דווחה'} {formatDate(f.reported_at)}
        {f.reported_by && ` · ${f.reported_by}`}
      </p>
      {!f.is_open && (
        <p className="mt-1 text-sm text-green-800">
          טופלה {formatDate(f.resolved_at)}
          {f.resolved_by && ` · ע"י ${f.resolved_by}`}
          {f.resolution && <span className="text-ink"> · מה נעשה: {f.resolution}</span>}
        </p>
      )}
      {f.is_open &&
        (resolving ? (
          <ResolveForm fault={f} onDone={() => setResolving(false)} />
        ) : (
          <Button size="sm" variant="secondary" className="mt-3" icon={<Check className="size-4" />} onClick={() => setResolving(true)}>
            סימון כטופלה
          </Button>
        ))}
    </li>
  )
}

/** The manager marks an open fault handled: handled by phone, or in a visit without being marked. */
function ResolveForm({ fault, onDone }: { fault: FaultRow; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const reportedDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(fault.reported_at))
  const [day, setDay] = useState(todayIso())
  const [resolution, setResolution] = useState('')
  const resolve = useMutation({
    mutationFn: () => api.post(`/faults/${fault.id}/resolve`, { resolution, resolved_on: day }),
    onSuccess: async () => {
      await Promise.all(FAULT_QUERIES.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      toast('התקלה סומנה כטופלה', 'success')
      onDone()
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  return (
    <div className="mt-3 grid gap-3 rounded-lg bg-page p-3 sm:grid-cols-[180px_1fr]">
      <TextInput type="date" label="טופלה בתאריך" value={day} min={reportedDay} max={todayIso()} onChange={(e) => setDay(e.target.value || todayIso())} />
      <TextInput label="מה נעשה (רשות)" value={resolution} maxLength={2000} onChange={(e) => setResolution(e.target.value)} />
      <div className="flex gap-2 sm:col-span-2">
        <Button size="sm" loading={resolve.isPending} onClick={() => resolve.mutate()}>
          שמירה
        </Button>
        <Button size="sm" variant="neutral" onClick={onDone}>
          ביטול
        </Button>
      </div>
    </div>
  )
}

/** A fault a customer reported from afar: opened for the site, open until someone handles it there. */
function OpenFaultForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const sites = useSiteOptions()
  const [siteId, setSiteId] = useState<number | null>(null)
  const [deviceId, setDeviceId] = useState('')
  const [severity, setSeverity] = useState<FaultSeverity>('medium')
  const [partIds, setPartIds] = useState<number[]>([])
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const devices = useQuery({
    queryKey: ['visit-devices', siteId],
    queryFn: () => api.get<SiteDevices>(`/sites/${siteId}/devices-for-visit`),
    enabled: siteId !== null,
  })
  const save = useMutation({
    mutationFn: () =>
      api.post('/faults/customer', {
        site_id: siteId,
        device_id: deviceId ? Number(deviceId) : null,
        severity,
        part_ids: partIds,
        description,
      }),
    onSuccess: async () => {
      await Promise.all(FAULT_QUERIES.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      toast('התקלה נפתחה. היא תופיע לטכנאי עד שיסמנו שטופלה.', 'success')
      onDone()
    },
    onError: (e) => setError(errorMessage(e)),
  })
  const submit = () => {
    if (siteId === null) return setError('יש לבחור אתר.')
    if (!description.trim()) return setError('יש לתאר את התקלה.')
    setError(null)
    save.mutate()
  }
  return (
    <Card title="פתיחת תקלה - דיווח לקוח" className="mb-5">
      <p className="-mt-1 mb-3 text-sm text-muted">
        התקלה תישאר פתוחה, ותופיע בסדר העבודה של הטכנאי, בהמלצה השבועית ובתיעוד הביקור באתר - עד שיסמנו שטופלה.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <SiteCombobox label="אתר" options={sites.data ?? []} value={siteId} onChange={(id) => (setSiteId(id), setDeviceId(''))} required />
        <SelectInput
          label="מכשיר"
          value={deviceId}
          onChange={(e) => setDeviceId(e.target.value)}
          disabled={siteId === null}
          placeholder="כללי - האתר"
          options={(devices.data?.devices ?? []).map((d) => ({ value: d.id, label: `${d.serial_number}${d.location ? ` · ${d.location}` : ''}` }))}
        />
        <SelectInput label="חומרה" value={severity} onChange={(e) => setSeverity(e.target.value as FaultSeverity)} options={options(severityLabel)} />
        <div className="sm:col-span-2">
          <FaultPartPicker value={partIds} onChange={setPartIds} />
        </div>
        <TextArea
          label="תיאור התקלה"
          className="sm:col-span-2"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={2000}
          required
        />
      </div>
      {error && (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button loading={save.isPending} onClick={submit}>
          פתיחת התקלה
        </Button>
        <Button variant="neutral" onClick={onDone}>
          ביטול
        </Button>
      </div>
    </Card>
  )
}

function HandlingCard({ data }: { data: FaultsReport }) {
  return (
    <Card title="זמן טיפול בתקופה">
      <p className="-mt-1 mb-2 text-xs text-muted">
        חציון = הזמן של תקלה "רגילה": חצי טופלו מהר יותר וחצי לאט יותר. תקלה אחת שנשארה פתוחה חודשיים לא מעוותת אותו, כמו שהיא מעוותת ממוצע.
      </p>
      <table className="w-full text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-1 text-right font-semibold">חומרה</th>
            <th className="py-1 font-semibold">טופלו</th>
            <th className="py-1 font-semibold">חציון</th>
            <th className="py-1 font-semibold">ממוצע</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line text-center tabular-nums">
          {data.handling.map((h) => (
            <tr key={h.severity ?? 'all'} className={cx(h.severity === null && 'font-bold')}>
              <td className="py-1.5 text-right">{h.severity ? severityLabel[h.severity] : 'הכל'}</td>
              <td>{h.handled}</td>
              <td>{h.median_days === null ? '-' : formatNumber(h.median_days)}</td>
              <td>{h.avg_days === null ? '-' : formatNumber(h.avg_days)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function PartsCard({ data }: { data: FaultsReport }) {
  return (
    <Card title="חלקים שמתקלקלים">
      {data.parts.length === 0 ? (
        <p className="text-sm text-muted">לא דווחו תקלות בתקופה.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-1 text-right font-semibold">חלק</th>
              <th className="py-1 font-semibold">תקלות</th>
              <th className="py-1 font-semibold">טופלו</th>
              <th className="py-1 font-semibold">ימים לטיפול</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line text-center tabular-nums">
            {data.parts.map((p) => (
              <tr key={p.part ?? 'none'}>
                <td className={cx('py-1.5 text-right', p.part === null && 'text-muted')}>{p.part ?? 'לא צוין'}</td>
                <td>{p.faults}</td>
                <td>{p.handled}</td>
                <td>{p.avg_days === null ? '-' : formatNumber(p.avg_days)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}
