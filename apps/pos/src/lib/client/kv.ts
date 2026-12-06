/**
 * E25 · Almacén local de la caja (IndexedDB) con respaldo en memoria para
 * pruebas. Guarda valores clonables (incluidas CryptoKey no exportables).
 */
export interface KV {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  del(key: string): Promise<void>
  clear(): Promise<void>
}

export function memoryKV(): KV {
  const m = new Map<string, unknown>()
  return {
    async get<T>(k: string) { return m.get(k) as T | undefined },
    async set(k, v) { m.set(k, v) },
    async del(k) { m.delete(k) },
    async clear() { m.clear() },
  }
}

const DB = 'merkiai-pos'
const STORE = 'kv'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export function idbKV(): KV {
  let dbp: Promise<IDBDatabase> | null = null
  const db = () => (dbp ??= openDb())
  const run = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> =>
    db().then((d) => new Promise<T>((resolve, reject) => {
      const tx = d.transaction(STORE, mode)
      const r = fn(tx.objectStore(STORE))
      r.onsuccess = () => resolve(r.result as T)
      r.onerror = () => reject(r.error)
    }))
  return {
    get: <T>(k: string) => run<T | undefined>('readonly', (s) => s.get(k)),
    set: (k, v) => run<void>('readwrite', (s) => s.put(v, k)),
    del: (k) => run<void>('readwrite', (s) => s.delete(k)),
    clear: () => run<void>('readwrite', (s) => s.clear()),
  }
}

let shared: KV | null = null
export const kv = (): KV => (shared ??= typeof indexedDB !== 'undefined' ? idbKV() : memoryKV())
export const setKV = (k: KV) => { shared = k }
