/** HU-149 · PATCH { isDefault: true } marca por defecto · DELETE elimina (sus tarifas también; los productos vuelven a la por defecto). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { setDefaultTaxClass, deleteTaxClass, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

const idOf = async (p: Promise<{ id: string }>) => { const n = Number((await p).id); return Number.isInteger(n) && n > 0 ? n : null }

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = await idOf(params)
  const body = (await req.json().catch(() => ({}))) as { isDefault?: unknown }
  if (!id || body.isDefault !== true) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  try { await setDefaultTaxClass(g.db, g.user.tenantId, id) } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 }) }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'tax.class_default', entity: 'tax_class', entityId: id, summary: 'Clase de impuesto por defecto' })
  return NextResponse.json({ ok: true })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = await idOf(params)
  if (!id) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  try { await deleteTaxClass(g.db, g.user.tenantId, id) } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 }) }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'tax.class_delete', entity: 'tax_class', entityId: id, summary: 'Clase de impuesto eliminada' })
  return NextResponse.json({ ok: true })
}
