/**
 * HU-137 AC-1 / HU-473 · Mantener el índice vectorial al día desde el panel.
 * Al crear, editar, activar/desactivar o borrar productos se re-sincronizan sus
 * vectores DESPUÉS de responder (no frena el guardado). Productos inactivos o
 * borrados salen del índice. Sin proveedor de embeddings: no hace nada.
 */
import { after } from 'next/server'
import { aiEnabledForTenant, embeddingsFromEnv, indexProducts, loadProductsForIndex, removeProductEmbeddings, type EmbeddingProvider, type IndexResult } from '@merkiai/database'
import { getAdminDb } from './admin-db'

export function embeddingsProvider(): EmbeddingProvider | null {
  // Defensivo: algunos tests simulan @merkiai/database sin esta función.
  try {
    return typeof embeddingsFromEnv === 'function' ? embeddingsFromEnv(process.env) : null
  } catch {
    return null
  }
}

/** Sincroniza ya (para el reindexado manual y las pruebas). */
export async function syncProductIndexNow(tenantId: string, ids?: number[], provider = embeddingsProvider()): Promise<IndexResult | null> {
  if (!provider) return null
  const db = getAdminDb(tenantId)
  // HU-477 AC-4 · tienda con la IA apagada: no se envía nada al proveedor.
  if (typeof aiEnabledForTenant === 'function' && !(await aiEnabledForTenant(db, tenantId))) return null
  const products = await loadProductsForIndex(db, tenantId, ids)
  if (ids?.length) {
    const active = new Set(products.map((p) => p.id))
    await removeProductEmbeddings(db, tenantId, ids.filter((id) => !active.has(id))).catch(() => undefined)
  }
  return indexProducts(db, tenantId, provider, products)
}

/** Programa la sincronización tras la respuesta. Nunca lanza. */
export function scheduleProductIndex(tenantId: string, ids: number[]): void {
  const clean = ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)
  if (!clean.length || !embeddingsProvider()) return
  const job = () => syncProductIndexNow(tenantId, clean).then(() => undefined).catch(() => undefined)
  try {
    after(job)
  } catch {
    void job()
  }
}
