/** Hebrew display text for enum values (the API speaks English values). */

import type {
  BillingCycle,
  ContractStatus,
  EmailStatus,
  FaultSeverity,
  FaultStatus,
  GeographicArea,
  Ladder,
  MaterialCategory,
  MaterialUnit,
  Role,
  RouteGroup,
  RoundStatus,
  SiteStatus,
} from './types'

export const roleLabel: Record<Role, string> = {
  operations_manager: 'מנהל תפעול',
  field_technician: 'טכנאי שטח',
  producer: 'מפיק',
  marketing_manager: 'מנהל שיווק',
}

export const siteStatusLabel: Record<SiteStatus, string> = {
  active: 'פעיל',
  inactive: 'לא פעיל',
  archived: 'בארכיון',
}

export const areaLabel: Record<GeographicArea, string> = {
  north: 'צפון',
  central: 'מרכז',
  south: 'דרום',
}

/** All the ladders a site needs - its own first, then any its devices need - e.g. "קטן, גדול". */
export function ladderList(siteLadder: Ladder, deviceLadders: readonly Ladder[] = []): string {
  return [...new Set([siteLadder, ...deviceLadders])].map((l) => ladderLabel[l]).join(', ')
}

export const emailStatusLabel: Record<EmailStatus, string> = {
  sent: 'נשלח',
  failed: 'נכשל',
  not_configured: 'לא נשלח - חשבון המייל לא הוגדר',
  dev_outbox: 'נשמר לבדיקה (סביבת פיתוח)',
}

/** The company's fixed routes, in the order they are listed */
export const routeGroupLabel: Record<RouteGroup, string> = {
  center: 'מרכז (מודיעין עד תל אביב)',
  sharon: 'נתניה, פתח תקווה וגבעת הדמו',
  south: 'באר שבע',
}

export const ladderLabel: Record<Ladder, string> = {
  none: 'לא נדרש',
  small: 'קטן',
  large: 'גדול',
  on_site: 'יש במקום',
}


export const severityLabel: Record<FaultSeverity, string> = {
  low: 'נמוכה',
  medium: 'בינונית',
  urgent: 'דחופה',
}

export const faultStatusLabel: Record<FaultStatus, string> = {
  open: 'פתוחה',
  in_progress: 'בטיפול',
  resolved: 'טופלה',
  closed: 'סגורה',
}

export const categoryLabel: Record<MaterialCategory, string> = {
  scent: 'ריח',
  cleaning_agent: 'חומר ניקוי',
  preservative: 'חומר משמר',
}

export const unitLabel: Record<MaterialUnit, string> = {
  liters: 'ליטר',
  kilograms: 'ק"ג',
  units: 'יחידות',
}


export const roundStatusLabel: Record<RoundStatus, string> = {
  pending_review: 'ממתין לבדיקה',
  approved: 'אושר',
  in_transit: 'בדרך',
  completed: 'הושלם',
}

export const contractStatusLabel: Record<ContractStatus, string> = {
  active: 'פעיל',
  pending_renewal: 'ממתין לחידוש',
  expired: 'פג תוקף',
  cancelled: 'בוטל',
}

export const billingLabel: Record<BillingCycle, string> = {
  monthly: 'חודשי',
  quarterly: 'רבעוני',
  annual: 'שנתי',
}


export function options<K extends string>(labels: Record<K, string>): { value: K; label: string }[] {
  return (Object.keys(labels) as K[]).map((value) => ({ value, label: labels[value] }))
}

/** "אתר אחד" / "3 אתרים" style counting. */
export function count(n: number, one: string, many: string): string {
  return n === 1 ? one : `${n} ${many}`
}

/** Contact roles offered in the site form; any other role is typed in ("אחר") */
export const contactRoles = ['מנהל', 'מנהל תחזוקה']

/** A site contact as one line: "דנה לוי (מנהל תחזוקה)" */
export function contactLabel(name: string | null | undefined, role: string | null | undefined): string {
  return [name, role && `(${role})`].filter(Boolean).join(' ')
}

export const serviceIntervalLabel: Record<1 | 2 | 3, string> = { 1: 'כל סבב', 2: 'כל 2 סבבים', 3: 'כל 3 סבבים' }

export const serviceIntervalOptions = ([1, 2, 3] as const).map((n) => ({ value: n, label: serviceIntervalLabel[n] }))
