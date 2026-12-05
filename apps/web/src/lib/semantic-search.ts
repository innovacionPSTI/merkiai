/**
 * HU-119 · Búsqueda semántica del storefront (CU-IA-03).
 *
 * Devuelve ids de productos por similitud o `[]` si no aplica (sin llave, modelo
 * no aprobado en producción, consulta corta, tope superado, falla o lentitud):
 * en esos casos la tienda usa solo la búsqueda por texto (AC-2).
 * Control de costo (HU-474): caché de resultados por tienda+consulta y tope de
 * llamadas al proveedor por tienda y minuto (por instancia).
 */
import { aiEnabledForTenant, embeddingsFromEnv, semanticProductMatches, type Db, type EmbeddingProvider } from '@merkiai/database'

const CACHE_TTL_MS = 10 * 60_000
const CACHE_MAX = 500
export const SEMANTIC_CALLS_PER_MINUTE = 120

const cache = new Map<string, { ids: number[]; at: number }>()
const calls = new Map<string, { n: number; resetAt: number }>()
/** HU-477 AC-4 · interruptor de la tienda, cacheado 60 s. */
const enabledCache = new Map<string, { on: boolean; at: number }>()
const ENABLED_TTL_MS = 60_000

async function tenantAllowsAI(db: Db, tenantId: string, now: number): Promise<boolean> {
  const c = enabledCache.get(tenantId)
  if (c && now - c.at < ENABLED_TTL_MS) return c.on
  const on = await aiEnabledForTenant(db, tenantId).catch(() => true)
  enabledCache.set(tenantId, { on, at: now })
  return on
}

let provider: EmbeddingProvider | null | undefined
function getProvider(): EmbeddingProvider | null {
  if (provider === undefined) provider = embeddingsFromEnv(process.env)
  return provider
}

export function normalizeSearchQuery(q: string): string {
  return q.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 300)
}

function allowCall(tenantId: string, now: number): boolean {
  const c = calls.get(tenantId)
  if (!c || now >= c.resetAt) { calls.set(tenantId, { n: 1, resetAt: now + 60_000 }); return true }
  if (c.n >= SEMANTIC_CALLS_PER_MINUTE) return false
  c.n++
  return true
}

export async function semanticProductIds(db: Db, tenantId: string, query: string, opts: { limit?: number; now?: number; provider?: EmbeddingProvider | null } = {}): Promise<number[]> {
  const p = opts.provider !== undefined ? opts.provider : getProvider()
  const q = normalizeSearchQuery(query)
  if (!p || q.length < 3) return []
  const now = opts.now ?? Date.now()
  if (!(await tenantAllowsAI(db, tenantId, now))) return []
  const key = `${tenantId}|${p.model}|${q}`
  const hit = cache.get(key)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.ids.slice(0, opts.limit ?? 24)
  if (!allowCall(tenantId, now)) return []
  const matches = await semanticProductMatches(db, p, q, { limit: 24 })
  if (!matches) return []
  const ids = matches.map((m) => m.product_id)
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string)
  cache.set(key, { ids, at: now })
  return ids.slice(0, opts.limit ?? 24)
}

/** Solo pruebas. */
export function __resetSemanticSearch() { cache.clear(); calls.clear(); enabledCache.clear(); provider = undefined }
