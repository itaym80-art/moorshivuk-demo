const TZ = 'Asia/Jerusalem'

const dateFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
const numberFmt = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 })
const moneyFmt = new Intl.NumberFormat('he-IL', { style: 'currency', currency: 'ILS', maximumFractionDigits: 2 })

const dayFmt = new Intl.DateTimeFormat('he-IL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'numeric' })

/** A date-only value ("2026-11-05") is a calendar day - never shift it by timezone. */
function parse(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value)
}

export function formatDate(value: string | null | undefined): string {
  return value ? dateFmt.format(parse(value)) : '-'
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '-'
  const d = parse(value)
  return `${dateFmt.format(d)} ${timeFmt.format(d)}`
}

export function formatNumber(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '-'
  return numberFmt.format(Number(value))
}

export function formatMoney(value: string | number): string {
  return moneyFmt.format(Number(value))
}

/** Today's calendar date in Israel, as YYYY-MM-DD. */
/** "יום שלישי, 25.11" - a day being planned */
export function formatDay(value: string): string {
  return dayFmt.format(parse(value))
}

/** The calendar day `days` after an ISO day ("2026-11-23" + 1 = "2026-11-24"). */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Hebrew "today" / "1 day" / "N days". */
export function formatDays(days: number): string {
  if (days <= 0) return 'היום'
  if (days === 1) return 'יום אחד'
  return `${days} ימים`
}
