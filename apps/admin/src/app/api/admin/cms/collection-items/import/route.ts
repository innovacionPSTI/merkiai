/**
 * POST /api/admin/cms/collection-items/import { collection_key, csv, publish } —
 * E23 · HU-340 · importación masiva de registros (p. ej. directorios grandes).
 * Crea registros nuevos (no actualiza existentes), respeta el límite del plan y
 * devuelve los errores por línea.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { importCollectionCsv, countCollectionItems, logAudit } from '@merkiai/database'
import { getTenantEntitlements, requireFeature, resolveLimit, EntitlementError, FEATURES, LIMITS } from '@/lib/entitlements'

export const dynamic = 'force-dynamic'
const MAX_CSV_BYTES = 2 * 1024 * 1024

export async function POST(req: NextRequest) {
  const user = await getAdminUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const b = (await req.json().catch(() => ({}))) as { collection_key?: unknown; csv?: unknown; publish?: unknown }
  const key = typeof b.collection_key === 'string' ? b.collection_key : ''
  const csv = typeof b.csv === 'string' ? b.csv : ''
  if (!key || !csv.trim()) return NextResponse.json({ error: 'Falta la colección o el archivo.' }, { status: 400 })
  if (csv.length > MAX_CSV_BYTES) return NextResponse.json({ error: 'El archivo supera 2 MB.' }, { status: 400 })
  const db = getAdminDb(user.tenantId)
  let maxNew: number | null = null
  const { entitlements } = await getTenantEntitlements(user.tenantId)
  if (entitlements) {
    try { requireFeature(entitlements, FEATURES.COLLECTIONS) } catch (e) {
      if (e instanceof EntitlementError) return NextResponse.json({ error: e.message, code: e.code, key: e.key }, { status: 402 })
      throw e
    }
    const limit = resolveLimit(entitlements, LIMITS.MAX_COLLECTION_RECORDS)
    if (limit != null) maxNew = Math.max(0, limit - (await countCollectionItems(key, db)))
  }
  try {
    const r = await importCollectionCsv(db, user.tenantId, key, csv, { publish: b.publish === true, maxNew })
    if (r.created) await logAudit(db, { tenantId: user.tenantId, actorEmail: user.email, actorRole: user.role, action: 'collection.import', entity: 'collection', entityId: key, summary: `${r.created} registro(s) importados por CSV` })
    return NextResponse.json(r)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo importar' }, { status: 400 })
  }
}
