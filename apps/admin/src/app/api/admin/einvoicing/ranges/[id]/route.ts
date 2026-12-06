/** HU-166 · Activar/desactivar una numeración: PATCH { active } */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { setNumberingRangeActive, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  const body = (await req.json().catch(() => ({}))) as { active?: unknown }
  if (!Number.isInteger(id) || typeof body.active !== 'boolean') return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  await setNumberingRangeActive(g.db, g.user.tenantId, id, body.active)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'einvoicing.range_toggle', entity: 'fiscal_numbering_range', entityId: id, summary: body.active ? 'Numeración activada' : 'Numeración desactivada' })
  return NextResponse.json({ ok: true })
}
