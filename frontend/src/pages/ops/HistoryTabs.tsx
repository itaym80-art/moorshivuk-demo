import { Link } from 'react-router'
import { cx } from '../../components/ui'

const TABS = [
  { to: '/ops/visits', label: 'ביקורים שבוצעו' },
  { to: '/ops/untreated', label: 'מה לא טופל בחודש' },
] as const

/** The manager's visit history: what was done, and what was not treated in a month. */
export function HistoryTabs({ active }: { active: (typeof TABS)[number]['to'] }) {
  return (
    <nav aria-label="היסטוריה" className="mb-4 flex gap-1 border-b border-line">
      {TABS.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          aria-current={tab.to === active ? 'page' : undefined}
          className={cx(
            '-mb-px border-b-2 px-4 py-2 text-sm font-semibold',
            tab.to === active ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
