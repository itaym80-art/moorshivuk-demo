/** Helpers of the faults report (D32). Months are "YYYY-MM". */

/** The month `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
  const n = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`
}

/** How long a handled fault took: "באותו יום" / "תוך יום" / "תוך 4 ימים". */
export function handledIn(days: number): string {
  if (days <= 0) return 'באותו יום'
  if (days === 1) return 'תוך יום'
  return `תוך ${days} ימים`
}

/** How long a fault has been open: "נפתחה היום" / "פתוחה יום אחד" / "פתוחה 12 ימים". */
export function openFor(days: number): string {
  if (days <= 0) return 'נפתחה היום'
  if (days === 1) return 'פתוחה יום אחד'
  return `פתוחה ${days} ימים`
}
