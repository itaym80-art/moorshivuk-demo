import { Droplet, Wrench } from 'lucide-react'
import {
  contractStatusLabel,
  faultStatusLabel,
  roundStatusLabel,
  severityLabel,
  siteStatusLabel,
} from '../lib/labels'
import type { ContractStatus, FaultSeverity, FaultStatus, RoundStatus, SiteStatus } from '../lib/types'
import { formatDate } from '../lib/format'
import { scentColor } from '../lib/scentColors'
import { Badge, cx } from './ui'

/** A site with faults waiting to be handled - so they are not forgotten on the next visit. */
export function OpenFaultsBadge({ count }: { count: number | undefined }) {
  if (!count) return null
  return (
    <Badge tone="red">
      <Wrench className="me-1 inline size-3" aria-hidden />
      {count === 1 ? 'תקלה פתוחה' : `${count} תקלות פתוחות`}
    </Badge>
  )
}

export function SeverityBadge({ severity }: { severity: FaultSeverity }) {
  const tone = severity === 'urgent' ? 'red' : severity === 'medium' ? 'amber' : 'blue'
  return <Badge tone={tone}>{severityLabel[severity]}</Badge>
}

export function FaultStatusBadge({ status }: { status: FaultStatus }) {
  const tone = status === 'open' ? 'red' : status === 'in_progress' ? 'amber' : 'green'
  return <Badge tone={tone}>{faultStatusLabel[status]}</Badge>
}

export function SiteStatusBadge({ status }: { status: SiteStatus }) {
  return <Badge tone={status === 'active' ? 'green' : 'gray'}>{siteStatusLabel[status]}</Badge>
}

export function ActiveBadge({ active }: { active: boolean }) {
  return <Badge tone={active ? 'green' : 'gray'}>{active ? 'פעיל' : 'לא פעיל'}</Badge>
}

export function RoundStatusBadge({ status }: { status: RoundStatus }) {
  return <Badge tone={status === 'pending_review' ? 'amber' : 'green'}>{roundStatusLabel[status]}</Badge>
}


export function ContractStatusBadge({ status }: { status: ContractStatus }) {
  const tone = status === 'active' ? 'green' : status === 'pending_renewal' ? 'amber' : 'gray'
  return <Badge tone={tone}>{contractStatusLabel[status]}</Badge>
}

/** The scent a device is filled with - large, in the scent's own colour, so the technician picks the right bottle. */
export function ScentTag({ scent, size = 'md' }: { scent: string | null; size?: 'sm' | 'md' }) {
  if (!scent) return <span className="text-sm text-muted">ללא ריח</span>
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg font-bold ring-1 ring-inset',
        scentColor(scent),
        size === 'md' ? 'px-3 py-1 text-base' : 'px-2 py-0.5 text-sm',
      )}
    >
      <Droplet className={size === 'md' ? 'size-4' : 'size-3.5'} aria-hidden />
      <span className="sr-only">ריח: </span>
      {scent}
    </span>
  )
}

/** When a device's turn comes, in rounds of 4 weeks: 1 = now (by the end of the coming week). */
export function roundsLabel(rounds: number): string {
  if (rounds <= 0) return rounds === 0 ? 'באיחור סבב אחד' : `באיחור ${1 - rounds} סבבים`
  if (rounds === 1) return 'בתורו עכשיו'
  if (rounds === 2) return 'בסבב הבא'
  return `בעוד ${rounds - 1} סבבים`
}

/** Rounds (4 weeks each) until a device is due again, counted from its last treatment. */
export function ServiceCountdown({ rounds, date }: { rounds: number | null; date?: string | null }) {
  if (rounds === null) return <Badge tone="gray">טרם טופל</Badge>
  const tone = rounds <= 0 ? 'red' : rounds === 1 ? 'amber' : 'green'
  return (
    <Badge tone={tone}>
      {roundsLabel(rounds)}
      {date && <span className="ms-1 font-normal opacity-80">({formatDate(date).slice(0, 5)})</span>}
    </Badge>
  )
}

/** Due now: never treated, late, or its date falls by the end of the coming week. */
export const isDueNow = (rounds: number | null) => rounds === null || rounds <= 1
