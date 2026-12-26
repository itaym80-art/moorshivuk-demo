import { useQuery } from '@tanstack/react-query'
import { CalendarClock, Check, ClipboardCheck, ClipboardList, Home, Move, RotateCcw, Settings2, Truck, Wrench } from 'lucide-react'
import { useState } from 'react'
import { useMe } from '../../auth/auth'
import { KpiChip, NavTile, PageHeader } from '../../components/layout'
import { SortableGrid, type GridItem } from '../../components/SortableGrid'
import { Button } from '../../components/ui'
import { api, errorMessage } from '../../lib/api'
import { useHomeLayout } from '../../lib/homeLayout'
import { applyOrder } from '../../lib/order'
import type { OperationsDashboard } from '../../lib/types'

/**
 * The manager's home. Its squares - the figures and the screens - can be rearranged by dragging
 * ("סידור המסך"); the order is kept on the server, per user, so it follows them to the phone.
 */
export default function OpsHome() {
  const { data: me } = useMe()
  const { data } = useQuery({
    queryKey: ['dashboard', 'operations'],
    queryFn: () => api.get<OperationsDashboard>('/dashboard/operations'),
  })
  const kpi = (n: number | undefined) => (n === undefined ? '…' : n)
  const [editing, setEditing] = useState(false)

  const figures: GridItem[] = [
    { id: 'pending', label: 'המלצות ממתינות', node: <KpiChip value={kpi(data?.pending_rounds)} label="המלצות ממתינות" /> },
    { id: 'sites', label: 'אתרים פעילים', node: <KpiChip value={kpi(data?.active_sites)} label="אתרים פעילים" /> },
    { id: 'devices', label: 'מכשירים פעילים', node: <KpiChip value={kpi(data?.active_devices)} label="מכשירים פעילים" /> },
    {
      id: 'faults',
      label: 'תקלות פתוחות',
      node: (
        <KpiChip
          value={kpi(data?.open_faults)}
          label={data?.open_faults ? `תקלות פתוחות · ב-${data.sites_with_open_faults} אתרים` : 'תקלות פתוחות'}
          to="/ops/faults?status=open"
        />
      ),
    },
  ]
  const tiles: GridItem[] = [
    {
      id: 'sites',
      label: 'ניהול אתרים',
      node: <NavTile to="/ops/sites" icon={<Home className="size-6" />} title="ניהול אתרים" description="חיפוש, הוספה, עדכון והשבתה של כרטיסי אתר" />,
    },
    {
      id: 'devices',
      label: 'ניהול מכשירים',
      node: <NavTile to="/ops/devices" icon={<Settings2 className="size-6" />} title="ניהול מכשירים" description="הוספה, עדכון והשבתה של מכשירים באתרים" />,
    },
    {
      id: 'rounds',
      label: 'סקירה ועריכה של המלצת העמסה',
      node: (
        <NavTile
          to="/ops/rounds"
          icon={<Truck className="size-6" />}
          title="סקירה ועריכה של המלצת העמסה"
          description="אישור והתאמת כמויות לסבבי הטעינה"
        />
      ),
    },
    {
      id: 'visit',
      label: 'תיעוד ביקור באתר',
      node: (
        <NavTile
          to="/ops/visit"
          icon={<ClipboardCheck className="size-6" />}
          title="תיעוד ביקור באתר"
          description="סימון המכשירים שטופלו, דיווח תקלות וסימון תקלות שטופלו"
        />
      ),
    },
    {
      id: 'visits',
      label: 'היסטוריית ביקורים',
      node: (
        <NavTile
          to="/ops/visits"
          icon={<ClipboardList className="size-6" />}
          title="היסטוריית ביקורים"
          description="כל הביקורים שבוצעו בשטח, לפי מתעד ותקופה - וגם מה לא טופל בחודש"
        />
      ),
    },
    {
      id: 'faults',
      label: 'תקלות',
      node: (
        <NavTile
          to="/ops/faults"
          icon={<Wrench className="size-6" />}
          title="תקלות"
          description="פתיחת תקלה מדיווח לקוח, מה פתוח ומה טופל, ותוך כמה זמן"
        />
      ),
    },
    {
      id: 'weekly',
      label: 'המלצה לשבוע הקרוב',
      node: (
        <NavTile
          to="/ops/weekly"
          icon={<CalendarClock className="size-6" />}
          title="המלצה לשבוע הקרוב"
          description="מה צריך לטפל השבוע - לפי תדירות כל מכשיר (סבב = 4 שבועות), כולל מה שבאיחור"
        />
      ),
    },
  ]
  const { layout, save, saveError, ready } = useHomeLayout(me?.id)
  const figuresOrder = applyOrder(figures.map((i) => i.id), layout.figures)
  const tilesOrder = applyOrder(tiles.map((i) => i.id), layout.tiles)
  const customized = layout.figures !== null || layout.tiles !== null

  return (
    <>
      <PageHeader
        title={`שלום, ${me?.full_name ?? ''}`}
        subtitle="ניהול תפעולי - אתרים, מכשירים, סבבים וביקורים"
        actions={
          editing ? (
            <>
              {customized && (
                <Button variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => save({ figures: null, tiles: null })}>
                  איפוס הסדר
                </Button>
              )}
              <Button icon={<Check className="size-4" />} onClick={() => setEditing(false)}>
                סיום
              </Button>
            </>
          ) : (
            <Button disabled={!ready} variant="neutral" icon={<Move className="size-4" />} onClick={() => setEditing(true)}>
              סידור המסך
            </Button>
          )
        }
      />
      {editing && (
        <p className="mb-4 rounded-lg bg-chip px-3 py-2 text-sm text-accent">
          גוררים ריבוע למקום שרוצים (בטלפון - לחיצה ארוכה ואז גרירה). הסדר נשמר למשתמש שלכם ומופיע גם בטלפון וגם במחשב.
        </p>
      )}
      {saveError && (
        <p role="alert" className="mb-4 text-sm text-red-700">
          הסדר לא נשמר: {errorMessage(saveError)}
        </p>
      )}
      <SortableGrid
        items={figures}
        order={figuresOrder}
        onReorder={(order) => save({ ...layout, figures: order })}
        editing={editing}
        className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"
      />
      <SortableGrid items={tiles} order={tilesOrder} onReorder={(order) => save({ ...layout, tiles: order })} editing={editing} className="grid gap-4 md:grid-cols-2" />
    </>
  )
}
