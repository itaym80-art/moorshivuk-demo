import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { ScentTag } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { KpiChip, Ltr, PageHeader } from '../../components/layout'
import { Alert, Badge, Button, Card, EmptyState, Spinner } from '../../components/ui'
import { api, download, errorMessage } from '../../lib/api'
import { formatDate, todayIso } from '../../lib/format'
import { serviceIntervalLabel } from '../../lib/labels'
import type { UntreatedReport, UntreatedSite } from '../../lib/types'
import { HistoryTabs } from './HistoryTabs'

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']

/** "2026-11" -> "נובמבר 2026" */
const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`

/** The month `delta` months from "YYYY-MM". */
function shiftMonth(month: string, delta: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
}

/**
 * What was not treated in a month: devices whose turn came (last treatment + 4, 8 or 12 weeks)
 * by the end of the month - or by today, for this month - and were still not treated.
 * Followed day by day: a device drops off once it is treated.
 */
export default function UntreatedReportPage() {
  const [params, setParams] = useSearchParams()
  const thisMonth = todayIso().slice(0, 7)
  const month = /^\d{4}-\d{2}$/.test(params.get('month') ?? '') && params.get('month')! <= thisMonth ? params.get('month')! : thisMonth
  const setMonth = (m: string) => setParams(m === thisMonth ? {} : { month: m }, { replace: true })
  const { alert } = useFeedback()
  const [exporting, setExporting] = useState(false)

  const report = useQuery({
    queryKey: ['reports', 'untreated', month],
    queryFn: () => api.get<UntreatedReport>('/reports/untreated', { month }),
  })

  const exportExcel = async () => {
    setExporting(true)
    try {
      await download('/reports/untreated/export', { month }, `לא-טופלו-${month}.xlsx`)
    } catch (e) {
      await alert({ title: 'הייצוא נכשל', message: errorMessage(e), tone: 'warning' })
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="היסטוריית ביקורים"
        subtitle='מכשירים שהגיע תורם עד סוף החודש (לפי התדירות של כל מכשיר: 4, 8 או 12 שבועות מהטיפול האחרון) ולא טופלו. בחודש הנוכחי - נכון להיום; מכשיר שמטופל יורד מהרשימה.'
        back="/ops"
        actions={
          <Button variant="secondary" icon={<Download className="size-4" />} loading={exporting} onClick={() => void exportExcel()}>
            ייצוא לאקסל
          </Button>
        }
      />

      <HistoryTabs active="/ops/untreated" />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Button variant="neutral" size="sm" icon={<ChevronRight className="size-4" />} onClick={() => setMonth(shiftMonth(month, -1))}>
          חודש קודם
        </Button>
        <input
          type="month"
          aria-label="חודש"
          className="h-9 rounded-lg border border-line bg-card px-2 text-sm"
          value={month}
          max={thisMonth}
          onChange={(e) => e.target.value && setMonth(e.target.value)}
        />
        <Button variant="neutral" size="sm" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
          חודש הבא
          <ChevronLeft className="size-4" />
        </Button>
        <span className="text-lg font-bold">{monthName(month)}</span>
        {report.data?.in_progress && <Badge tone="blue">החודש עוד לא נגמר - נכון ל-{formatDate(report.data.cutoff)}</Badge>}
      </div>

      {report.isPending ? (
        <Spinner />
      ) : report.isError ? (
        <Alert>{errorMessage(report.error)}</Alert>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
            <KpiChip value={report.data.overdue_count} label="מכשירים שלא טופלו" tone={report.data.overdue_count > 0 ? 'urgent' : undefined} />
            <KpiChip value={report.data.overdue.length} label="אתרים" />
            <KpiChip value={report.data.never_treated_count} label="מכשירים שטרם טופלו מעולם" />
          </div>

          {report.data.overdue.length === 0 ? (
            <EmptyState>כל המכשירים שהגיע תורם ב{monthName(month)} טופלו.</EmptyState>
          ) : (
            <div className="space-y-3">
              {report.data.overdue.map((s) => (
                <SiteCard key={s.site.id} site={s} />
              ))}
            </div>
          )}

          {report.data.never_treated.length > 0 && (
            <details className="mt-5 rounded-xl border border-dashed border-line bg-card">
              <summary className="cursor-pointer px-4 py-3 font-semibold">
                מכשירים שטרם טופלו מעולם ({report.data.never_treated_count}) - אין להם עדיין מועד לפי תדירות
              </summary>
              <div className="space-y-3 p-4 pt-1">
                {report.data.never_treated.map((s) => (
                  <SiteCard key={s.site.id} site={s} />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </>
  )
}

function SiteCard({ site }: { site: UntreatedSite }) {
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {site.site.name}
          <span className="text-sm font-normal text-muted">{site.city}</span>
          <Badge tone="gray">{site.devices.length} מכשירים</Badge>
          {!site.in_general_round && <Badge tone="gray">לא במסלול קבוע</Badge>}
        </span>
      }
    >
      <ul className="divide-y divide-line rounded-lg border border-line">
        {site.devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <ScentTag scent={d.scent} size="sm" />
              <Ltr>{d.serial_number}</Ltr>
              {d.location && <span className="text-muted">· {d.location}</span>}
            </span>
            {d.due_date && (
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                {serviceIntervalLabel[d.service_interval_rounds]} · טופל {formatDate(d.last_treated_at)} · מועד {formatDate(d.due_date)}
                <Badge tone={(d.days_late ?? 0) > 21 ? 'red' : 'amber'}>
                  {d.days_late === 0 ? 'המועד היום' : `${d.days_late} ימי איחור`}
                </Badge>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
