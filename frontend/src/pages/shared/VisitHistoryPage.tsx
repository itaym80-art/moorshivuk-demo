import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileSpreadsheet, Pencil } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../../auth/auth'
import { ScentTag, SeverityBadge } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { Ltr, PageHeader } from '../../components/layout'
import { DataTable } from '../../components/table'
import { Alert, Button, Card, EmptyState, FilterSelect, Spinner, TextArea, TextInput } from '../../components/ui'
import { SiteCombobox } from '../../components/SiteCombobox'
import { api, download, errorMessage } from '../../lib/api'
import { emailStatusLabel } from '../../lib/labels'
import { addDays, formatDate, formatDateTime, todayIso } from '../../lib/format'
import { useSiteOptions, useVisitDocumenters } from '../../lib/queries'
import { HistoryTabs } from '../ops/HistoryTabs'
import type { EmailLogEntry, EmailOutcome, SiteDevices, VisitDetail, VisitFault, VisitListItem } from '../../lib/types'

/** Visit history. A technician sees their own visits; the manager sees everyone's, by technician. */
export default function VisitHistoryPage() {
  const { data: me } = useMe()
  const isManager = me?.role === 'operations_manager'
  const [siteId, setSiteId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const [period, setPeriod] = useState('30')
  const [selected, setSelected] = useState<number | null>(null)
  const sites = useSiteOptions()
  const technicians = useVisitDocumenters(isManager)

  const visits = useQuery({
    queryKey: ['visits', siteId, employeeId, period],
    queryFn: () => api.get<VisitListItem[]>('/visits', { site_id: siteId, employee_id: employeeId, period }),
    placeholderData: (prev) => prev,
  })
  const rows = visits.data ?? []
  const filtered = siteId || employeeId || period !== '30'
  const { alert } = useFeedback()
  // The same filters as the list on screen
  const exportExcel = useMutation({
    mutationFn: () =>
      download('/visits/export', { site_id: siteId, employee_id: employeeId, period }, `היסטוריית-טיפולים-${todayIso()}.xlsx`),
    onError: (error) => void alert({ title: 'הייצוא נכשל', message: errorMessage(error), tone: 'error' }),
  })

  return (
    <>
      <PageHeader title={isManager ? 'היסטוריית ביקורים' : 'היסטוריית הביקורים שלי'} back={isManager ? '/ops' : '/field'} />
      {isManager && <HistoryTabs active="/ops/visits" />}
      <div className="mb-4 flex flex-wrap items-center gap-4 rounded-xl border border-line bg-card p-3">
        <SiteCombobox
          inline
          label="אתר:"
          emptyLabel="כל האתרים"
          options={sites.data ?? []}
          value={siteId ? Number(siteId) : null}
          onChange={(id) => setSiteId(id ? String(id) : '')}
        />
        {isManager && (
          <FilterSelect
            label="מתעד:"
            value={employeeId}
            onChange={setEmployeeId}
            options={[{ value: '', label: 'כל העובדים' }, ...(technicians.data ?? []).map((t) => ({ value: String(t.id), label: t.full_name }))]}
          />
        )}
        <FilterSelect
          label="תקופה:"
          value={period}
          onChange={setPeriod}
          options={[
            { value: '30', label: '30 הימים האחרונים' },
            { value: '90', label: '90 הימים האחרונים' },
            { value: 'all', label: 'הכל' },
          ]}
        />
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => (setSiteId(''), setEmployeeId(''), setPeriod('30'))}>
            ניקוי סינון
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="ms-auto"
          icon={<FileSpreadsheet className="size-4" />}
          loading={exportExcel.isPending}
          disabled={rows.length === 0}
          onClick={() => exportExcel.mutate()}
        >
          ייצוא לאקסל
        </Button>
      </div>
      {visits.isPending ? (
        <Spinner />
      ) : visits.isError ? (
        <Alert>{errorMessage(visits.error)}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState>
          {filtered ? 'לא נמצאו ביקורים התואמים לסינון' : isManager ? 'עדיין לא תועדו ביקורים.' : 'עדיין לא תיעדת ביקורים.'}
        </EmptyState>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[1fr_420px]">
          <div>
            <p className="mb-2 text-sm text-muted">{rows.length === 1 ? 'נמצא ביקור אחד' : `נמצאו ${rows.length} ביקורים`}</p>
            <DataTable
              rows={rows}
              rowKey={(v) => v.id}
              selectedKey={selected}
              onRowClick={(v) => setSelected(v.id)}
              columns={[
                {
                  key: 'site',
                  header: 'אתר',
                  primary: true,
                  render: (v) => (
                    <button
                      type="button"
                      className="font-semibold text-accent hover:underline"
                      onClick={(e) => {
                        e.stopPropagation()
                        setSiteId(String(v.site.id))
                      }}
                    >
                      {v.site.name}
                    </button>
                  ),
                },
                { key: 'date', header: 'תאריך', render: (v) => formatDate(v.completed_at) },
                { key: 'address', header: 'כתובת', desktopOnly: true, render: (v) => v.site_address },
                ...(isManager ? [{ key: 'tech', header: 'תועד ע"י', render: (v: VisitListItem) => v.technician }] : []),
                { key: 'treated', header: 'מכשירים שטופלו', render: (v) => v.treatment_count },
                { key: 'faults', header: 'תקלות', render: faultSummary },
                { key: 'notes', header: 'הערות', render: (v) => v.notes ?? '-' },
              ]}
            />
          </div>
          <div className="xl:sticky xl:top-20 xl:self-start">
            {selected ? <VisitPanel visitId={selected} /> : <EmptyState>יש לבחור ביקור כדי לראות את המכשירים שטופלו, ההערות עליהם והתקלות</EmptyState>}
          </div>
        </div>
      )}
    </>
  )
}

function VisitPanel({ visitId }: { visitId: number }) {
  const { data: me } = useMe()
  const [editing, setEditing] = useState(false)
  const visit = useQuery({ queryKey: ['visits', 'detail', visitId], queryFn: () => api.get<VisitDetail>(`/visits/${visitId}`) })
  if (visit.isPending) return <Spinner />
  if (visit.isError) return <Alert>{errorMessage(visit.error)}</Alert>
  const v = visit.data
  if (editing) return <VisitEditor key={v.id} visit={v} onDone={() => setEditing(false)} />
  return (
    <Card
      title={`טיפולים במכשירים - ${v.site.name}, ${formatDate(v.completed_at)}`}
      actions={
        me?.role === 'operations_manager' && (
          <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
            עריכה
          </Button>
        )
      }
    >
      <p className="mb-3 text-sm text-muted">
        {v.technician} · {formatDateTime(v.completed_at)}
      </p>
      {v.notes && <p className="mb-3 rounded-lg bg-page p-3 text-sm">{v.notes}</p>}
      {v.treatments.length === 0 ? (
        <p className="text-sm text-muted">לא נרשמו טיפולים במכשירים בביקור זה</p>
      ) : (
        <ul className="divide-y divide-line">
          {v.treatments.map((t) => (
            <li key={t.device_id} className="py-2.5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  <Ltr>{t.serial_number}</Ltr>
                  {t.location && <span className="font-normal text-muted"> · {t.location}</span>}
                </span>
                {t.scent && <ScentTag scent={t.scent} size="sm" />}
              </div>
              {t.notes && <p className="mt-1">הערות הטכנאי: {t.notes}</p>}
              {t.photo_id && <p className="text-muted">תמונה: צורפה</p>}
            </li>
          ))}
        </ul>
      )}
      {v.faults.length > 0 && (
        <FaultList title="תקלות שדווחו בביקור" faults={v.faults} showStatus />
      )}
      {v.resolved_faults.length > 0 && <FaultList title="תקלות שטופלו בביקור" faults={v.resolved_faults} showReported />}
      {v.emails.length > 0 && <VisitEmails visitId={v.id} emails={v.emails} />}
    </Card>
  )
}

/** The visit's Israel calendar day, YYYY-MM-DD */
const visitDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(iso))

/** The manager corrects a visit: the day it took place, its notes, and which devices were treated. */
function VisitEditor({ visit, onDone }: { visit: VisitDetail; onDone: () => void }) {
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const [date, setDate] = useState(visitDay(visit.completed_at))
  const [notes, setNotes] = useState(visit.notes ?? '')
  const [chosen, setChosen] = useState(() => new Set(visit.treatments.map((t) => t.device_id)))
  const [error, setError] = useState<string | null>(null)
  const site = useQuery({
    queryKey: ['visit-devices', visit.site.id],
    queryFn: () => api.get<SiteDevices>(`/sites/${visit.site.id}/devices-for-visit`),
  })
  // The site's active devices, and any treated in the visit that is no longer active
  const devices = [
    ...(site.data?.devices ?? []).map((d) => ({ id: d.id, serial_number: d.serial_number, location: d.location })),
    ...visit.treatments
      .filter((t) => !(site.data?.devices ?? []).some((d) => d.id === t.device_id))
      .map((t) => ({ id: t.device_id, serial_number: t.serial_number, location: t.location })),
  ]
  const toggle = (id: number) =>
    setChosen((all) => {
      const next = new Set(all)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const save = useMutation({
    mutationFn: () => api.put<VisitListItem>(`/visits/${visit.id}`, { visit_date: date, notes, device_ids: [...chosen] }),
    onSuccess: async () => {
      await Promise.all(
        [['visits'], ['reports'], ['dashboard'], ['visit-devices'], ['devices'], ['sites']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      toast('הביקור עודכן', 'success')
      onDone()
    },
    onError: (e) => setError(errorMessage(e)),
  })
  return (
    <Card title={`עריכת ביקור - ${visit.site.name}`}>
      <p className="-mt-1 mb-3 text-sm text-muted">
        תועד ע"י {visit.technician}. שינוי התאריך או המכשירים מעדכן את מועד הטיפול הבא שלהם. לא נשלח מייל על השינוי.
      </p>
      <div className="space-y-4">
        <TextInput
          type="date"
          label="תאריך הביקור"
          className="max-w-xs"
          value={date}
          min={addDays(todayIso(), -365)}
          max={todayIso()}
          onChange={(e) => setDate(e.target.value)}
        />
        <fieldset>
          <legend className="mb-1 text-sm font-semibold">מכשירים שטופלו</legend>
          {site.isPending ? (
            <Spinner />
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {devices.map((d) => (
                <li key={d.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                    <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={chosen.has(d.id)} onChange={() => toggle(d.id)} />
                    <Ltr>{d.serial_number}</Ltr>
                    {d.location && <span className="text-muted">· {d.location}</span>}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <TextArea label="הערות לביקור" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2">
          <Button loading={save.isPending} disabled={!date} onClick={() => (setError(null), save.mutate())}>
            שמירה
          </Button>
          <Button variant="neutral" onClick={onDone}>
            ביטול
          </Button>
        </div>
      </div>
    </Card>
  )
}

/** The e-mails to the site's customers about the visit; the manager can re-send to whoever did not get it. */
function VisitEmails({ visitId, emails }: { visitId: number; emails: EmailLogEntry[] }) {
  const { data: me } = useMe()
  const queryClient = useQueryClient()
  const { toast } = useFeedback()
  const resend = useMutation({
    mutationFn: () => api.post<EmailOutcome>(`/visits/${visitId}/emails/resend`),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ['visits', 'detail', visitId] })
      toast(r.sent.length ? `המייל נשלח אל: ${r.sent.join(', ')}` : 'המייל לא נשלח.', r.sent.length ? 'success' : 'error')
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  })
  // The latest attempt per address
  const latest = [...new Map(emails.map((e) => [e.recipient_email.toLowerCase(), e])).values()]
  const missing = latest.some((e) => e.status !== 'sent')
  return (
    <section className="mt-4 border-t border-line pt-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">מייל ללקוחות</h3>
        {me?.role === 'operations_manager' && missing && (
          <Button size="sm" variant="secondary" loading={resend.isPending} onClick={() => resend.mutate()}>
            שליחה חוזרת
          </Button>
        )}
      </div>
      <ul className="space-y-1 text-sm">
        {latest.map((e) => (
          <li key={e.recipient_email}>
            <span className="font-semibold">{e.recipient_name}</span> <Ltr>{e.recipient_email}</Ltr> -{' '}
            <span className={e.status === 'sent' ? 'text-green-800' : e.status === 'failed' ? 'text-red-700' : 'text-muted'}>
              {emailStatusLabel[e.status]}
            </span>
            {e.error && <span className="block text-xs text-muted">{e.error}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function faultSummary(v: VisitListItem): string {
  const parts = []
  if (v.fault_count) parts.push(v.fault_count === 1 ? 'דווחה 1' : `דווחו ${v.fault_count}`)
  if (v.resolved_fault_count) parts.push(v.resolved_fault_count === 1 ? 'טופלה 1' : `טופלו ${v.resolved_fault_count}`)
  return parts.join(' · ') || '-'
}

/** Faults of a visit. Reported ones show whether they were handled since; handled ones show when they were reported. */
function FaultList({
  title,
  faults,
  showStatus = false,
  showReported = false,
}: {
  title: string
  faults: VisitFault[]
  showStatus?: boolean
  showReported?: boolean
}) {
  return (
    <section className="mt-4 border-t border-line pt-3">
      <h3 className="mb-1 font-semibold">{title}</h3>
      <ul className="divide-y divide-line">
        {faults.map((f) => {
          const handled = f.resolved_at !== null
          return (
            <li key={f.id} className="py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity={f.severity} />
                <span className="text-muted">{f.device_serial ? <Ltr>{f.device_serial}</Ltr> : 'כללי - האתר'}</span>
              </div>
              <p className="mt-1">
                {f.parts.length > 0 && <span className="font-semibold">{f.parts.join(', ')} · </span>}
                {f.description}
              </p>
              {showReported && (
                <p className="text-muted">
                  דווחה {formatDate(f.reported_at)}
                  {f.reported_by && ` · ${f.reported_by}`}
                </p>
              )}
              {showStatus && !handled && <p className="font-semibold text-red-700">עדיין לא טופלה</p>}
              {showStatus && handled && (
                <p className="font-semibold text-green-700">
                  טופלה {formatDate(f.resolved_at)}
                  {f.resolved_by && ` · ${f.resolved_by}`}
                </p>
              )}
              {f.resolution && <p>מה נעשה: {f.resolution}</p>}
              {f.photo_id && <p className="text-muted">תמונה: צורפה</p>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
