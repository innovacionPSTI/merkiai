/**
 * HU-477 AC-1 · Resumen del uso de IA de la tienda (últimos 30 días): totales,
 * bloqueos por los filtros, fallas, tokens y latencia. Sin texto ni actores.
 */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { listRecentAIEvents, summarizeAIEvents } from '@merkiai/database'

export const dynamic = 'force-dynamic'

export async function GET() {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const rows = await listRecentAIEvents(getAdminDb(adminUser.tenantId), adminUser.tenantId, { sinceMs: 30 * 86_400_000, limit: 5000 }).catch(() => [])
  return NextResponse.json(summarizeAIEvents(rows))
}
