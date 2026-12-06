/** HU-149 · Crear clase de impuesto: POST { name, isDefault } */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createTaxClass, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function POST(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; isDefault?: unknown }
  try {
    const c = await createTaxClass(g.db, g.user.tenantId, String(body.name ?? ''), body.isDefault === true)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'tax.class_create', entity: 'tax_class', entityId: c.id, summary: `Clase de impuesto «${c.name}»` })
    return NextResponse.json({ class: c }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
