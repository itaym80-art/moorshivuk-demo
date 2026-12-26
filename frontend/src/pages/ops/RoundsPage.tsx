import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2, Truck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { EquipmentList } from '../../components/EquipmentList'
import { RoundStatusBadge } from '../../components/badges'
import { useFeedback } from '../../components/feedback'
import { PageHeader } from '../../components/layout'
import { Alert, Button, Card, EmptyState, Spinner, cx } from '../../components/ui'
import { ApiError, api, errorMessage } from '../../lib/api'
import { formatDate, formatDateTime, formatNumber } from '../../lib/format'
import { unitLabel } from '../../lib/labels'
import type { RoundDetail, RoundSummary } from '../../lib/types'

interface RoundsOut {
  pending: RoundSummary[]
  history: RoundSummary[]
}

export default function RoundsPage() {
  const [selected, setSelected] = useState<number | null>(null)
  const rounds = useQuery({ queryKey: ['rounds'], queryFn: () => api.get<RoundsOut>('/rounds') })

  return (
    <>
      <PageHeader
        title="סבבים והמלצות העמסה"
        subtitle="בחירת סבב ממתין, בדיקת הכמויות ואישור הטעינה"
        back="/ops"
        actions={
          <Link to="/ops/rounds/new">
            <Button icon={<Plus className="size-4" />}>סבב חדש לפי אתרים</Button>
          </Link>
        }
      />
      {rounds.isPending ? (
        <Spinner />
      ) : rounds.isError ? (
        <Alert>{errorMessage(rounds.error)}</Alert>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
          <div className="space-y-5">
            <Card title="סבבים ממתינים">
              {rounds.data.pending.length === 0 ? (
                <p className="text-sm text-muted">אין סבבים ממתינים לבדיקת העמסה.</p>
              ) : (
                <ul className="space-y-2">
                  {rounds.data.pending.map((r) => (
                    <RoundCard key={r.id} round={r} active={selected === r.id} onClick={() => setSelected(r.id)} />
                  ))}
                </ul>
              )}
            </Card>
            <Card title="המלצות קודמות">
              {rounds.data.history.length === 0 ? (
                <p className="text-sm text-muted">אין עדיין המלצות קודמות.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {rounds.data.history.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setSelected(r.id)}
                        className={cx('w-full px-1 py-2.5 text-right text-sm hover:bg-chip/50', selected === r.id && 'bg-chip')}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">סבב #{r.id}</span>
                          <RoundStatusBadge status={r.status} />
                        </div>
                        <div className="text-muted">
                          {formatDate(r.service_date)} · {r.approved_by ? `אושר על ידי ${r.approved_by}` : 'טרם אושר'}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          {selected ? (
            <RoundDetailView key={selected} roundId={selected} onDeleted={() => setSelected(null)} />
          ) : (
            <EmptyState>יש לבחור סבב מהרשימה כדי לראות את פרטי ההמלצה.</EmptyState>
          )}
        </div>
      )}
    </>
  )
}

function RoundCard({ round, active, onClick }: { round: RoundSummary; active: boolean; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={cx(
          'flex w-full items-start gap-3 rounded-lg border p-3 text-right transition hover:border-accent',
          active ? 'border-accent bg-chip' : 'border-line bg-white',
        )}
      >
        <Truck className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">סבב #{round.id}</span>
            <RoundStatusBadge status={round.status} />
          </div>
          <div className="text-sm text-muted">
            {formatDate(round.service_date)}
            {round.technician && ` · ${round.technician.name}`}
          </div>
          <div className="text-sm text-muted">
            {round.site_count} אתרים · {formatNumber(round.total_recommended)} ליטר
          </div>
        </div>
      </button>
    </li>
  )
}

function RoundDetailView({ roundId, onDeleted }: { roundId: number; onDeleted: () => void }) {
  const queryClient = useQueryClient()
  const { confirm, alert, toast } = useFeedback()
  const round = useQuery({ queryKey: ['rounds', roundId], queryFn: () => api.get<RoundDetail>(`/rounds/${roundId}`) })
  const [editing, setEditing] = useState(false)
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [notes, setNotes] = useState<Record<number, string>>({})

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['rounds'] })
    await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  }

  const approve = useMutation({
    mutationFn: async ({ withEdits }: { withEdits: boolean }) => {
      const r = round.data!
      const items = r.items.map((i) => ({
        item_id: i.id,
        actual_quantity: withEdits ? (quantities[i.id] ?? i.recommended_quantity).trim() : i.recommended_quantity,
        note: withEdits ? notes[i.id] || null : null,
      }))
      for (const it of items) {
        const value = Number(it.actual_quantity)
        if (it.actual_quantity === '' || Number.isNaN(value)) throw new ApiError(400, 'כמות להעמסה חייבת להיות מספר תקין.')
        if (value < 0) throw new ApiError(400, 'כמות להעמסה אינה יכולה להיות שלילית.')
      }
      const ok = await confirm({
        title: 'אישור טעינה',
        message: withEdits ? 'לאשר את הטעינה עם הכמויות שהוזנו?' : 'לאשר את הטעינה עם הכמויות המומלצות?',
        confirmLabel: 'אישור הטעינה',
      })
      if (!ok) return null
      return api.post<RoundDetail>(`/rounds/${roundId}/approve`, { items })
    },
    onSuccess: async (result) => {
      if (!result) return
      setEditing(false)
      await refresh()
      toast(
        `המלצת הטעינה אושרה.${result.adjusted ? ' הכמויות הותאמו לעומת המלצת המערכת.' : ''}` +
          (result.technician && result.work_order_added != null
            ? ` ${result.work_order_added} אתרים נוספו לסדר העבודה של ${result.technician.name}.`
            : ''),
      )
    },
    onError: (error) => void alert({ title: 'לא ניתן לאשר', message: errorMessage(error), tone: 'error' }),
  })

  const remove = useMutation({
    mutationFn: async () => {
      const r = round.data!
      const ok = await confirm({
        title: 'מחיקת סבב',
        message:
          `האם למחוק את סבב #${r.id} (${formatDate(r.service_date)}) ואת המלצת ההעמסה שלו?
לא ניתן לבטל את המחיקה.` +
          (r.status !== 'pending_review' && r.technician
            ? `
האתרים שכבר נכנסו לסדר העבודה של ${r.technician.name} יישארו בו.`
            : ''),
        tone: 'warning',
        confirmLabel: 'מחיקה',
      })
      if (!ok) return false
      await api.delete(`/rounds/${roundId}`)
      return true
    },
    onSuccess: async (deleted) => {
      if (!deleted) return
      onDeleted()
      queryClient.removeQueries({ queryKey: ['rounds', roundId] })
      await refresh()
      toast('הסבב נמחק.')
    },
    onError: (error) => void alert({ title: 'לא ניתן למחוק', message: errorMessage(error), tone: 'error' }),
  })

  if (round.isPending) return <Spinner />
  if (round.isError) return <Alert>{errorMessage(round.error)}</Alert>
  const r = round.data
  const pending = r.status === 'pending_review'

  return (
    <div className="space-y-5">
      <Card
        title={
          <span className="flex items-center gap-2">
            סבב #{r.id} <RoundStatusBadge status={r.status} />
          </span>
        }
        actions={
          <>
            {pending && (
              <Link to={`/ops/rounds/${r.id}/edit`}>
                <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />}>
                  עריכת סבב
                </Button>
              </Link>
            )}
            <Button size="sm" variant="danger" icon={<Trash2 className="size-4" />} loading={remove.isPending} onClick={() => remove.mutate()}>
              מחיקה
            </Button>
          </>
        }
      >
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-muted">תאריך: </dt>
            <dd className="inline font-semibold">{formatDate(r.service_date)}</dd>
          </div>
          <div>
            <dt className="inline text-muted">טכנאי: </dt>
            <dd className="inline font-semibold">{r.technician?.name ?? 'לא שויך'}</dd>
          </div>
          {r.approved_by && (
            <div className="sm:col-span-2">
              <dt className="inline text-muted">אושר: </dt>
              <dd className="inline">
                {r.approved_by}, {formatDateTime(r.approved_at)}
              </dd>
            </div>
          )}
          <div className="sm:col-span-2">
            <dt className="text-muted">אתרים בסבב ({r.sites.length}):</dt>
            <dd className="mt-1">{r.sites.length ? r.sites.map((s) => s.name).join(', ') : '(אין אתרים משויכים)'}</dd>
          </div>
          {r.notes && (
            <div className="sm:col-span-2">
              <dt className="inline text-muted">הערות: </dt>
              <dd className="inline">{r.notes}</dd>
            </div>
          )}
        </dl>
      </Card>

      <Card title="חומרים ואישור">
        {r.items.length === 0 ? (
          <p className="text-sm text-muted">אין חומרים בהמלצה זו.</p>
        ) : (
          <div className="space-y-3">
            <EquipmentList equipment={r.equipment} />
            {editing && <p className="text-sm text-accent">ניתן לערוך את הכמות להעמסה ולהוסיף הערה (אופציונלי)</p>}
            {r.items.map((item) => {
              return (
                <div key={item.id} className="rounded-lg border border-line p-3">
                  <div className="font-bold">
                    {item.material.name} · מומלץ: {formatNumber(item.recommended_quantity)} {unitLabel[item.unit]}
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {item.device_count > 0
                      ? `${item.device_count} מכשירים ב-${item.site_count} אתרים בסבב × ${formatNumber(r.liters_per_device)} ליטר למכשיר.`
                      : 'אין כרגע מכשירים פעילים עם ריח זה באתרי הסבב.'}
                  </p>
                  {editing ? (
                    <div className="mt-2 grid gap-2 sm:grid-cols-[160px_1fr]">
                      <input
                        aria-label={`כמות להעמסה - ${item.material.name}`}
                        inputMode="decimal"
                        value={quantities[item.id] ?? item.recommended_quantity}
                        onChange={(e) => setQuantities((q) => ({ ...q, [item.id]: e.target.value }))}
                        className="h-10 rounded-lg border border-line bg-field px-3 text-[16px]"
                      />
                      <input
                        aria-label={`הערה - ${item.material.name}`}
                        placeholder="הערה (רשות)"
                        value={notes[item.id] ?? ''}
                        maxLength={300}
                        onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))}
                        className="h-10 rounded-lg border border-line bg-field px-3 text-[16px]"
                      />
                    </div>
                  ) : (
                    item.actual_quantity !== null && (
                      <p className="mt-1 text-sm">
                        להעמסה: <strong>{formatNumber(item.actual_quantity)}</strong> {unitLabel[item.unit]}
                        {item.actual_quantity !== item.recommended_quantity && ' (הותאם)'}
                        {item.note && ` · ${item.note}`}
                      </p>
                    )
                  )}
                </div>
              )
            })}
            {pending && (
              <div className="flex flex-wrap gap-2 pt-2">
                {editing ? (
                  <>
                    <Button loading={approve.isPending} onClick={() => approve.mutate({ withEdits: true })}>
                      אישור עם השינויים
                    </Button>
                    <Button variant="neutral" onClick={() => (setEditing(false), setQuantities({}), setNotes({}))}>
                      ביטול עריכה
                    </Button>
                  </>
                ) : (
                  <>
                    <Button loading={approve.isPending} onClick={() => approve.mutate({ withEdits: false })}>
                      אישור כמומלץ
                    </Button>
                    <Button variant="secondary" onClick={() => setEditing(true)}>
                      עריכת כמויות ואישור
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}
