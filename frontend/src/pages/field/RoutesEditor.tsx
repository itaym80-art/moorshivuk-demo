import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useState } from 'react'
import { SiteSearchBox } from '../../components/SiteSearchBox'
import { SortableList } from '../../components/SortableList'
import { useFeedback } from '../../components/feedback'
import { PageHeader } from '../../components/layout'
import { Alert, Button, Card, Spinner, cx } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { routeGroupLabel } from '../../lib/labels'
import type { RouteGroup, WorkOrderSite } from '../../lib/types'

const ROUTES = Object.keys(routeGroupLabel) as RouteGroup[]

/**
 * The fixed routes, arranged by hand: pick a route, then add sites to it, take them off and
 * drag (or arrow) them into the order they are done. The technician's "הוספת מסלול" adds a
 * route's sites (those due) in this order. A site taken off is on no fixed route - it can
 * still be added to a day by hand.
 */
export function RoutesEditor({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient()
  const { confirm, toast } = useFeedback()
  const sites = useQuery({ queryKey: ['work-order', 'sites'], queryFn: () => api.get<WorkOrderSite[]>('/work-order/sites') })
  const [route, setRoute] = useState<RouteGroup>('center')
  const [draft, setDraft] = useState<WorkOrderSite[] | null>(null)
  const [search, setSearch] = useState('')

  const all = sites.data ?? []
  const members = all.filter((s) => s.route_group === route && s.in_general_round)
  const items = draft ?? members
  const inList = new Set(items.map((s) => s.id))
  const addable = all
    .filter((s) => !inList.has(s.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      address: s.in_general_round ? `${s.address} · כעת במסלול ${routeGroupLabel[s.route_group]}` : s.address,
    }))

  const save = useMutation({
    mutationFn: () => api.put(`/sites/routes/${route}`, { site_ids: items.map((s) => s.id) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['sites'] })
      await queryClient.invalidateQueries({ queryKey: ['work-order'] })
      await queryClient.invalidateQueries({ queryKey: ['rounds'] })
      setDraft(null)
      toast('המסלול נשמר.')
    },
  })

  const switchRoute = async (next: RouteGroup) => {
    if (next === route) return
    if (draft) {
      const ok = await confirm({
        title: 'שינויים שלא נשמרו',
        message: 'השינויים במסלול הזה עוד לא נשמרו. לעבור בלי לשמור?',
        tone: 'warning',
        confirmLabel: 'מעבר בלי שמירה',
      })
      if (!ok) return
    }
    setDraft(null)
    setSearch('')
    setRoute(next)
  }

  const leave = async () => {
    if (draft) {
      const ok = await confirm({
        title: 'שינויים שלא נשמרו',
        message: 'השינויים במסלול עוד לא נשמרו. לצאת בלי לשמור?',
        tone: 'warning',
        confirmLabel: 'יציאה בלי שמירה',
      })
      if (!ok) return
    }
    onDone()
  }

  return (
    <>
      <PageHeader
        title="עריכת מסלולים קבועים"
        subtitle='בוחרים מסלול, מוסיפים או מורידים אתרים וגוררים (או מזיזים בחצים) לסדר הביצוע. בסדר העבודה, "הוספת מסלול" מוסיפה את אתרי המסלול שבתורם - בסדר הזה.'
      />
      {sites.isPending ? (
        <Spinner />
      ) : sites.isError ? (
        <Alert>{errorMessage(sites.error)}</Alert>
      ) : (
        <div className="max-w-2xl space-y-4">
          <fieldset aria-label="בחירת מסלול" className="flex flex-wrap gap-2">
            {ROUTES.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={r === route}
                onClick={() => void switchRoute(r)}
                className={cx(
                  'rounded-full border px-4 py-2 text-sm font-semibold transition',
                  r === route ? 'border-accent bg-chip text-ink' : 'border-line bg-card text-muted hover:border-accent',
                )}
              >
                {routeGroupLabel[r]}
              </button>
            ))}
          </fieldset>
          {save.isError && <Alert>{errorMessage(save.error)}</Alert>}
          <Card title={`מסלול ${routeGroupLabel[route]} · ${items.length} אתרים`}>
            <div className="mb-3">
              <SiteSearchBox
                value={search}
                onChange={setSearch}
                options={addable}
                placeholder="הוספת אתר למסלול"
                onPick={(o) => {
                  const site = all.find((s) => s.id === o.id)
                  if (site) setDraft([...items, site])
                  setSearch('')
                }}
              />
            </div>
            {items.length === 0 ? (
              <p className="text-sm text-muted">אין אתרים במסלול הזה. מוסיפים מהחיפוש למעלה.</p>
            ) : (
              <SortableList
                items={items}
                itemKey={(s) => s.id}
                itemLabel={(s) => s.name}
                onReorder={setDraft}
                render={(s) => (
                  <>
                    <span className="block truncate font-semibold">{s.name}</span>
                    <span className="block truncate text-xs text-muted">{s.address}</span>
                  </>
                )}
                actions={(s) => (
                  <button
                    type="button"
                    aria-label={`הוצאת ${s.name} מהמסלול`}
                    onClick={() => setDraft(items.filter((x) => x.id !== s.id))}
                    className="rounded p-2 text-red-700 hover:bg-red-50"
                  >
                    <X className="size-4" />
                  </button>
                )}
              />
            )}
          </Card>
          <div className="sticky bottom-0 flex gap-3 border-t border-line bg-page py-3">
            <Button size="lg" loading={save.isPending} disabled={!draft} onClick={() => save.mutate()}>
              שמירת המסלול
            </Button>
            <Button variant="neutral" size="lg" onClick={() => void leave()}>
              חזרה
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
