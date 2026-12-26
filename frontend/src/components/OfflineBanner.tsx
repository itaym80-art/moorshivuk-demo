import { CloudOff, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDateTime } from '../lib/format'
import { discardVisit } from '../lib/offline/visits'
import { useOnline, useQueuedVisits, useVisitSync } from '../lib/offline/useOffline'
import { useFeedback } from './feedback'
import { Button } from './ui'

/**
 * The technician's connection state: no connection, and the visit reports kept on the phone
 * until they are sent (automatically). A report the server refused can be sent again or dropped.
 */
export function OfflineBanner() {
  const online = useOnline()
  const queued = useQueuedVisits()
  const sync = useVisitSync()
  const { confirm, toast } = useFeedback()
  const [sending, setSending] = useState(false)
  const refused = queued.filter((v) => v.error)
  const waiting = queued.length - refused.length

  if (online && queued.length === 0) return null

  const sendNow = async () => {
    setSending(true)
    try {
      const sent = await sync()
      toast(sent ? (sent === 1 ? 'ביקור אחד נשלח.' : `${sent} ביקורים נשלחו.`) : 'עדיין אין חיבור לשרת.', sent ? 'success' : 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="border-b border-amber-300 bg-amber-50 text-amber-950" role="status">
      <div className="mx-auto max-w-6xl space-y-2 px-4 py-2.5 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {!online && (
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <CloudOff className="size-4" aria-hidden />
              אין חיבור לאינטרנט - אפשר להמשיך לתעד ביקורים
            </span>
          )}
          {waiting > 0 && (
            <span>{waiting === 1 ? 'ביקור אחד שמור בטלפון וממתין לשליחה' : `${waiting} ביקורים שמורים בטלפון וממתינים לשליחה`}</span>
          )}
          {queued.length > 0 && (
            <Button size="sm" variant="secondary" loading={sending} icon={<RefreshCw className="size-4" />} onClick={() => void sendNow()}>
              שליחה עכשיו
            </Button>
          )}
        </div>
        {refused.map((v) => (
          <div key={v.ref} className="flex flex-wrap items-center gap-2 rounded-lg bg-red-50 p-2 text-red-900">
            <span className="min-w-0 flex-1">
              הביקור ב{v.siteName} ({formatDateTime(v.queuedAt)}) לא התקבל: {v.error}
            </span>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 className="size-4" />}
              onClick={async () => {
                const ok = await confirm({
                  title: 'מחיקת הדיווח',
                  message: `למחוק מהטלפון את הדיווח על הביקור ב${v.siteName}? הוא לא יישלח.`,
                  tone: 'warning',
                  confirmLabel: 'מחיקה',
                })
                if (ok) await discardVisit(v.ref)
              }}
            >
              מחיקה
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
