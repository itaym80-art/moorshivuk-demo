/**
 * Keeps the technician's field data on the phone, so the work order and each stop's devices
 * can be opened where there is no connection: the signed-in user, the day's work order, the
 * site list and each site's devices and faults. Nothing else is kept, only for a field
 * technician, for at most a day, and it is wiped on sign-out.
 */
import { type QueryClient, dehydrate, hydrate } from '@tanstack/react-query'
import type { Me } from '../types'

const KEY = 'scentops-field-cache-v1'
const MAX_AGE_MS = 24 * 60 * 60 * 1000

const KEPT = (key: readonly unknown[]) =>
  key[0] === 'me' || key[0] === 'work-order' || key[0] === 'visit-devices' || (key[0] === 'sites' && key[1] === 'options')

interface Saved {
  savedAt: number
  userId: number
  state: ReturnType<typeof dehydrate>
}

function read(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Saved) : null
  } catch {
    return null
  }
}

export function clearFieldCache(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // storage unavailable: nothing was kept
  }
}

/** Restores what was kept (if fresh), then keeps it up to date as queries change. */
export function keepFieldCache(client: QueryClient): () => void {
  // Kept data must outlive the screens that show it (the default drops it after 5 minutes)
  for (const queryKey of [['me'], ['work-order'], ['visit-devices'], ['sites', 'options']])
    client.setQueryDefaults(queryKey, { gcTime: MAX_AGE_MS })
  const saved = read()
  if (saved && Date.now() - saved.savedAt < MAX_AGE_MS) {
    hydrate(client, saved.state)
    // The phone's copy is only a fallback: screens still load fresh data whenever they can
    void client.invalidateQueries({ predicate: (q) => KEPT(q.queryKey), refetchType: 'none' })
  } else if (saved) clearFieldCache()

  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    const me = client.getQueryData<Me | null>(['me'])
    if (!me || me.role !== 'field_technician') {
      if (me === null) clearFieldCache() // signed out
      return
    }
    const state = dehydrate(client, {
      shouldDehydrateQuery: (q) => q.state.status === 'success' && KEPT(q.queryKey),
    })
    try {
      localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), userId: me.id, state } satisfies Saved))
    } catch {
      // storage full or blocked: offline viewing just won't be available
    }
  }
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' && event.type !== 'removed') return
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  })
  // Don't lose the last change when the page is closed or reloaded within the delay
  const flush = () => {
    clearTimeout(timer)
    save()
  }
  window.addEventListener('pagehide', flush)
  return () => {
    clearTimeout(timer)
    unsubscribe()
    window.removeEventListener('pagehide', flush)
  }
}
