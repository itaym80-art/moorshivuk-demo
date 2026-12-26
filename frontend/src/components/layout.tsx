import { ArrowRight, LogOut } from 'lucide-react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { Link, Outlet, useNavigate } from 'react-router'
import { useLogout, useMe } from '../auth/auth'
import { roleLabel } from '../lib/labels'
import { visitQueue } from '../lib/offline/visits'
import type { Role } from '../lib/types'
import { OfflineBanner } from './OfflineBanner'
import { useFeedback } from './feedback'
import { cx } from './ui'

const workspace: Record<Role, string> = {
  operations_manager: 'ניהול תפעולי',
  field_technician: 'תפעול שטח',
  producer: 'ייצור ומלאי',
  marketing_manager: 'שיווק וחוזים',
}

export function themeFor(role: Role | undefined): string {
  return role === 'field_technician' ? 'field' : 'operations'
}

/** Header bar + page frame. The theme (accent colors) follows the signed-in role. */
export function AppShell() {
  const { data: me } = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const { confirm } = useFeedback()
  const queued = useSyncExternalStore(visitQueue.subscribe, visitQueue.getSnapshot)
  if (!me) return null

  const signOut = async () => {
    const mine = queued.filter((v) => v.employeeId === me.id).length
    // Reports still on the phone are sent only for the technician who wrote them
    if (
      mine > 0 &&
      !(await confirm({
        title: 'ביקורים שעדיין לא נשלחו',
        message: `${mine === 1 ? 'ביקור אחד שמור' : `${mine} ביקורים שמורים`} בטלפון ועדיין לא נשלחו. הם יישלחו בכניסה הבאה שלך מהטלפון הזה.\nלצאת בכל זאת?`,
        tone: 'warning',
        confirmLabel: 'יציאה',
      }))
    )
      return
    logout.mutate(undefined, { onSettled: () => navigate('/login', { replace: true }) })
  }
  return (
    <div data-theme={themeFor(me.role)} className="flex min-h-dvh flex-col bg-page">
      <header className="sticky top-0 z-30 bg-header text-white shadow-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
          <Link to="/" className="min-w-0">
            <div className="truncate text-lg font-bold leading-tight">ניחוח פלוס</div>
            <div className="truncate text-xs text-header-soft">{workspace[me.role]}</div>
          </Link>
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <div className="hidden min-w-0 text-left text-sm sm:block">
              <div className="truncate font-semibold">{me.full_name}</div>
              <div className="truncate text-xs text-header-soft">{roleLabel[me.role]}</div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-white/10 px-3 text-sm font-semibold hover:bg-white/20"
            >
              <LogOut className="size-4 rotate-180" aria-hidden />
              <span>יציאה</span>
            </button>
          </div>
        </div>
      </header>
      {(me.role === 'field_technician' || me.role === 'operations_manager') && <OfflineBanner />}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:py-8">
        <Outlet />
      </main>
    </div>
  )
}

/** Page title (right) with an optional back link and actions. */
export function PageHeader({
  title,
  subtitle,
  back,
  actions,
}: {
  title: string
  subtitle?: ReactNode
  back?: string
  actions?: ReactNode
}) {
  return (
    <div className="mb-5 space-y-3">
      {back && (
        <Link to={back} className="inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">
          <ArrowRight className="size-4" aria-hidden />
          חזרה
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-ink sm:text-[28px]">{title}</h1>
          {subtitle && <p className="mt-1 text-[15px] text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  )
}

/** A KPI chip: big number + caption (home screens). With `to`, it leads to the details. */
export function KpiChip({ value, label, tone, to }: { value: ReactNode; label: string; tone?: 'urgent'; to?: string }) {
  const className = cx(
    'block rounded-xl border bg-card px-4 py-3 shadow-sm',
    tone === 'urgent' ? 'border-red-200' : 'border-line',
    to && 'transition hover:border-accent hover:shadow-md',
  )
  const body = (
    <>
      <div className={cx('text-3xl font-bold', tone === 'urgent' ? 'text-red-700' : 'text-accent')}>{value}</div>
      <div className="mt-0.5 text-sm text-muted">{label}</div>
    </>
  )
  return to ? (
    <Link to={to} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  )
}

/** A large navigation tile (home screens). */
export function NavTile({
  to,
  icon,
  title,
  description,
  tone,
}: {
  to: string
  icon: ReactNode
  title: string
  description: string
  tone?: 'urgent'
}) {
  return (
    <Link
      to={to}
      className={cx(
        'group flex items-start gap-4 rounded-xl border bg-card p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md',
        tone === 'urgent' ? 'border-red-200' : 'border-line',
      )}
    >
      <div
        className={cx(
          'flex size-12 shrink-0 items-center justify-center rounded-xl',
          tone === 'urgent' ? 'bg-red-50 text-red-700' : 'bg-chip text-accent',
        )}
        aria-hidden
      >
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-lg font-bold text-ink group-hover:text-accent">{title}</div>
        <div className="mt-1 text-sm text-muted">{description}</div>
      </div>
    </Link>
  )
}

export function Ltr({ children }: { children: ReactNode }) {
  return <span className="ltr">{children}</span>
}
