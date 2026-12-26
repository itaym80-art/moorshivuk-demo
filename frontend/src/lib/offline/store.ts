/**
 * A tiny key-value store on the phone (IndexedDB), for work done without a connection:
 * visit reports waiting to be sent and the photos taken with them.
 */

export type StoreName = 'visits' | 'photos'

export interface KeyValueStore {
  get<T>(store: StoreName, key: string): Promise<T | undefined>
  all<T>(store: StoreName): Promise<T[]>
  put(store: StoreName, key: string, value: unknown): Promise<void>
  remove(store: StoreName, key: string): Promise<void>
  clear(store: StoreName): Promise<void>
}

const DB_NAME = 'scentops-offline'
const STORES: StoreName[] = ['visits', 'photos']

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      for (const name of STORES) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'))
  })
  return dbPromise
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const request = action(tx.objectStore(store))
    tx.oncomplete = () => resolve(request.result as T)
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB error'))
  })
}

const indexedDbStore: KeyValueStore = {
  get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
  all: (store) => run(store, 'readonly', (s) => s.getAll()),
  put: async (store, key, value) => void (await run(store, 'readwrite', (s) => s.put(value, key))),
  remove: async (store, key) => void (await run(store, 'readwrite', (s) => s.delete(key))),
  clear: async (store) => void (await run(store, 'readwrite', (s) => s.clear())),
}

/** In-memory stand-in (tests, or a browser without IndexedDB - then nothing survives a reload). */
export function memoryStore(): KeyValueStore {
  const data = new Map<string, Map<string, unknown>>()
  const of = (store: StoreName) => data.get(store) ?? data.set(store, new Map()).get(store)!
  return {
    get: async (store, key) => of(store).get(key) as never,
    all: async (store) => [...of(store).values()] as never,
    put: async (store, key, value) => void of(store).set(key, value),
    remove: async (store, key) => void of(store).delete(key),
    clear: async (store) => void of(store).clear(),
  }
}

let current: KeyValueStore = typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore

export const offlineStore = {
  get: <T>(store: StoreName, key: string) => current.get<T>(store, key),
  all: <T>(store: StoreName) => current.all<T>(store),
  put: (store: StoreName, key: string, value: unknown) => current.put(store, key, value),
  remove: (store: StoreName, key: string) => current.remove(store, key),
  clear: (store: StoreName) => current.clear(store),
}

/** Tests swap in a memory store. */
export function useStoreForTests(store: KeyValueStore): void {
  current = store
}
