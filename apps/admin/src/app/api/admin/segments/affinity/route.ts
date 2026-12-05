/**
 * HU-141 · Segmentos por afinidad.
 *   GET  → propuesta: grupos con tamaño y rasgos AGREGADOS (sin listar clientes).
 *   POST { selections: [{ key, name }] } → recalcula (determinista) y guarda los
 *        grupos elegidos como segmentos 'cluster' (usables en campañas VIP).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { loadCustomerProfiles, clusterProfiles, saveAffinitySegment, logAudit } from '@merkiai/database'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function compute(tenantId: string) {
  const db = getAdminDb(tenantId)
  const { profiles, categoryNames } = await loadCustomerProfiles(db, tenantId)
  return { db, result: clusterProfiles(profiles, categoryNames) }
}

export async function GET() {
  const user = await getAdminUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(user, 'clientes')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  const { result } = await compute(user.tenantId)
  return NextResponse.json({ ...result, clusters: result.clusters.map(({ customerIds: _ids, ...c }) => c) })
}

export async function POST(req: NextRequest) {
  const user = await getAdminUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(user, 'clientes')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  const body = (await req.json().catch(() => ({}))) as { selections?: Array<{ key?: unknown; name?: unknown }> }
  const selections = (Array.isArray(body.selections) ? body.selections : []).slice(0, 5)
    .map((s) => ({ key: Number(s.key), name: typeof s.name === 'string' ? s.name.trim() : '' }))
    .filter((s) => Number.isInteger(s.key) && s.key >= 0)
  if (!selections.length) return NextResponse.json({ error: 'Elige al menos un grupo.' }, { status: 400 })
  const { db, result } = await compute(user.tenantId)
  const saved: Array<{ id: number; name: string; size: number }> = []
  for (const s of selections) {
    const c = result.clusters.find((x) => x.key === s.key)
    if (!c) continue
    const name = s.name || c.suggestedName
    const id = await saveAffinitySegment(db, user.tenantId, c, name)
    saved.push({ id, name, size: c.size })
  }
  if (!saved.length) return NextResponse.json({ error: 'Los grupos cambiaron; vuelve a calcular.' }, { status: 409 })
  await logAudit(db, {
    tenantId: user.tenantId, actorEmail: user.email, actorRole: user.role, action: 'segments.affinity', entity: 'customer_segments',
    summary: `Segmentos por afinidad guardados: ${saved.map((s) => `${s.name} (${s.size})`).join(', ')}`, metadata: { saved: saved.map((s) => s.id) },
  })
  return NextResponse.json({ saved }, { status: 201 })
}
