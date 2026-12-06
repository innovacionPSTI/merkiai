/** HU-149 · Eliminar tarifa: DELETE */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { deleteTaxRule, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  try { await deleteTaxRule(g.db, g.user.tenantId, id) } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 }) }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'tax.rule_delete', entity: 'tax_rule', entityId: id, summary: 'Tarifa eliminada' })
  return NextResponse.json({ ok: true })
}
