import { KeyRound } from 'lucide-react'
import type { SiteEquipment } from '../lib/types'

/** Special items to load for a round's sites (e.g. a key). Nothing when no site needs one. */
export function EquipmentList({ equipment }: { equipment: SiteEquipment[] }) {
  if (equipment.length === 0) return null
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <p className="mb-1.5 flex items-center gap-1.5 font-bold">
        <KeyRound className="size-4" aria-hidden />
        ציוד מיוחד להעמסה
      </p>
      <ul className="space-y-1">
        {equipment.map((e) => (
          <li key={e.site.id}>
            <span className="font-semibold">{e.site.name}:</span> {e.equipment}
          </li>
        ))}
      </ul>
    </div>
  )
}
