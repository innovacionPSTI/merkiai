/**
 * E25 · HU-497 · imágenes del catálogo que usa la caja (primera imagen del
 * producto e imagen de cada variante), para generar las miniaturas que falten.
 */
import type { Db } from '../client'
import { storageUrlParts, THUMB_SUFFIX } from '../providers/storage'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/** URLs únicas de imágenes de productos activos que viven en el almacenamiento del tenant. */
export async function catalogImageUrls(db: Db, tenantId: string): Promise<string[]> {
  const { data } = await t(db).from('products').select('images, variants:product_variants(image_url)').eq('tenant_id', tenantId).eq('active', true).limit(5000)
  const urls = new Set<string>()
  for (const p of (data ?? []) as Array<{ images: unknown; variants: Array<{ image_url: string | null }> | null }>) {
    if (Array.isArray(p.images) && typeof p.images[0] === 'string') urls.add(p.images[0])
    for (const v of p.variants ?? []) if (v.image_url) urls.add(v.image_url)
  }
  return [...urls].filter((u) => storageUrlParts(u)?.tenantId === tenantId)
}

/** De las URLs dadas, las que aún no tienen miniatura (consulta HEAD a la URL pública). */
export async function missingThumbnails(urls: string[], fetchImpl: typeof fetch = fetch, concurrency = 8): Promise<string[]> {
  const missing: string[] = []
  let i = 0
  const worker = async () => {
    while (i < urls.length) {
      const u = urls[i++]
      const res = await fetchImpl(`${u.split(/[?#]/)[0]}${THUMB_SUFFIX}`, { method: 'HEAD' }).catch(() => null)
      if (!res || !res.ok) missing.push(u)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker))
  return missing
}
