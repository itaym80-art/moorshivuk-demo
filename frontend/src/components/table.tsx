import type { KeyboardEvent, ReactNode } from 'react'
import { cx } from './ui'

export interface Column<T> {
  key: string
  header: string
  render: (row: T) => ReactNode
  /** Shown as the card title on phones instead of a "label: value" line. */
  primary?: boolean
  className?: string
  /** Hide on phone cards (still in the desktop table). */
  desktopOnly?: boolean
}

/** A table on wide screens, a stack of cards on phones. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  actions,
  onRowClick,
  selectedKey,
}: {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string | number
  actions?: (row: T) => ReactNode
  onRowClick?: (row: T) => void
  selectedKey?: string | number | null
}) {
  const primary = columns.find((c) => c.primary)
  // Clickable rows are reachable and activatable from the keyboard too
  const rowHandlers = (row: T) =>
    onRowClick
      ? {
          onClick: () => onRowClick(row),
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onRowClick(row)
            }
          },
          tabIndex: 0,
        }
      : {}
  return (
    <>
      <div className="hidden overflow-x-auto rounded-xl border border-line bg-card shadow-sm md:block">
        <table className="w-full text-right text-sm">
          <thead className="bg-gray-50 text-xs font-semibold text-muted">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cx('px-4 py-3', c.className)}>
                  {c.header}
                </th>
              ))}
              {actions && <th className="px-4 py-3" aria-label="פעולות" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const key = rowKey(row)
              return (
                <tr
                  key={key}
                  {...rowHandlers(row)}
                  className={cx(
                    onRowClick && 'cursor-pointer hover:bg-chip/50',
                    selectedKey === key && 'bg-chip',
                  )}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={cx('px-4 py-3 align-middle', c.primary && 'font-semibold', c.className)}>
                      {c.render(row)}
                    </td>
                  ))}
                  {actions && (
                    <td className="px-4 py-2 text-left" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-2">{actions(row)}</div>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <ul className="space-y-3 md:hidden">
        {rows.map((row) => {
          const key = rowKey(row)
          return (
            <li
              key={key}
              {...rowHandlers(row)}
              className={cx(
                'rounded-xl border border-line bg-card p-4 shadow-sm',
                onRowClick && 'cursor-pointer',
                selectedKey === key && 'ring-2 ring-accent',
              )}
            >
              {primary && <div className="mb-2 text-base font-bold">{primary.render(row)}</div>}
              <dl className="space-y-1 text-sm">
                {columns
                  .filter((c) => !c.primary && !c.desktopOnly)
                  .map((c) => (
                    <div key={c.key} className="flex gap-2">
                      <dt className="shrink-0 text-muted">{c.header}:</dt>
                      <dd className="min-w-0 break-words">{c.render(row)}</dd>
                    </div>
                  ))}
              </dl>
              {actions && (
                <div className="mt-3 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  {actions(row)}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
