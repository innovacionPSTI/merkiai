/**
 * HU-137 AC-3 / HU-473 AC-5 · Estado y reindexado del índice de búsqueda
 * semántica de la tienda. Reindexar solo embebe lo que cambió (huella + modelo).
 *   GET  → { configured, model, indexed, otherModel }
 *   POST → { indexed, skipped, failed }
 */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanManageData } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { embeddingsProvider, syncProductIndexNow } from '@/lib/ai-index'
import { rateLimit } from '@/lib/rate-limit'
import { getEmbeddingCoverage } from '@merkiai/database'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const provider = embeddingsProvider()
  if (!provider) return NextResponse.json({ configured: false })
  const cov = await getEmbeddingCoverage(getAdminDb(adminUser.tenantId), adminUser.tenantId, provider.model).catch(() => ({ indexed: 0, otherModel: 0 }))
  return NextResponse.json({ configured: true, model: provider.model, ...cov })
}

export async function POST() {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanManageData(adminUser)) return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })
  if (!embeddingsProvider()) return NextResponse.json({ error: 'La búsqueda inteligente no está disponible en este momento.' }, { status: 503 })
  if (!rateLimit(`ai-reindex:${adminUser.tenantId}`, { limit: 3, windowMs: 10 * 60_000 }).ok) {
    return NextResponse.json({ error: 'Ya se reindexó hace poco. Intenta en unos minutos.' }, { status: 429 })
  }
  try {
    const r = await syncProductIndexNow(adminUser.tenantId)
    if (!r) return NextResponse.json({ error: 'La IA está desactivada en la configuración de la tienda.' }, { status: 403 })
    return NextResponse.json(r)
  } catch {
    return NextResponse.json({ error: 'No se pudo reindexar. Intenta de nuevo.' }, { status: 500 })
  }
}
