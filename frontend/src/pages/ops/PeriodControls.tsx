import { Download } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useFeedback } from '../../components/feedback'
import { Badge, Button } from '../../components/ui'
import { download, errorMessage } from '../../lib/api'
import { formatDate, todayIso } from '../../lib/format'
import { shiftMonth } from '../../lib/faultReport'

const MONTH = /^\d{4}-\d{2}$/
const PRESETS = [3, 6, 12] as const

/** The report's period, kept in the URL (?start=YYYY-MM&end=YYYY-MM): by default the last 6 months. */
export function usePeriod() {
  const [params, setParams] = useSearchParams()
  const thisMonth = todayIso().slice(0, 7)
  const param = (key: string) => {
    const v = params.get(key) ?? ''
    return MONTH.test(v) && v <= thisMonth ? v : null
  }
  const end = param('end') ?? thisMonth
  const start = param('start') ?? shiftMonth(end, -5)
  const setPeriod = (s: string, e: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('start', s)
        next.set('end', e)
        return next
      },
      { replace: true },
    )
  return { start, end, thisMonth, setPeriod }
}

/** From month - to month, with quick 3 / 6 / 12 months; `children` are more filters on the same bar. */
export function PeriodBar({ cutoff, inProgress, children }: { cutoff?: string; inProgress?: boolean; children?: ReactNode }) {
  const { start, end, thisMonth, setPeriod } = usePeriod()
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-card p-3">
      <label className="flex flex-col gap-1 text-sm font-semibold">
        מחודש
        <input
          type="month"
          className="h-9 rounded-lg border border-line bg-card px-2 font-normal"
          value={start}
          max={end}
          onChange={(e) => MONTH.test(e.target.value) && setPeriod(e.target.value, end)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-semibold">
        עד חודש
        <input
          type="month"
          className="h-9 rounded-lg border border-line bg-card px-2 font-normal"
          value={end}
          min={start}
          max={thisMonth}
          onChange={(e) => MONTH.test(e.target.value) && setPeriod(start, e.target.value)}
        />
      </label>
      <fieldset className="flex gap-1">
        <legend className="sr-only">תקופה מהירה</legend>
        {PRESETS.map((n) => {
          const active = end === thisMonth && start === shiftMonth(thisMonth, -(n - 1))
          return (
            <Button
              key={n}
              size="sm"
              variant={active ? 'primary' : 'neutral'}
              aria-pressed={active}
              onClick={() => setPeriod(shiftMonth(thisMonth, -(n - 1)), thisMonth)}
            >
              {n} חודשים
            </Button>
          )
        })}
      </fieldset>
      {children}
      {inProgress && cutoff && <Badge tone="blue">התקופה עוד לא נגמרה - נכון ל-{formatDate(cutoff)}</Badge>}
    </div>
  )
}

/** Downloads the report of the period as Excel. */
export function ExportButton({ path, filename }: { path: string; filename: string }) {
  const { start, end } = usePeriod()
  const { alert } = useFeedback()
  const [exporting, setExporting] = useState(false)
  const exportExcel = async () => {
    setExporting(true)
    try {
      await download(path, { start, end }, `${filename}-${start}-${end}.xlsx`)
    } catch (e) {
      await alert({ title: 'הייצוא נכשל', message: errorMessage(e), tone: 'warning' })
    } finally {
      setExporting(false)
    }
  }
  return (
    <Button variant="secondary" icon={<Download className="size-4" />} loading={exporting} onClick={() => void exportExcel()}>
      ייצוא לאקסל
    </Button>
  )
}
