/**
 * HU-166 · Proveedor de facturación: PUT { provider | null }.
 * Crea (si no existe) y activa la instancia `invoicing` del proveedor elegido.
 * Los proveedores reales pedirán credenciales en este mismo flujo (registry).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getProviderDef, listInstances, createInstance, setActiveInstance, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function PUT(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const tenantId = g.user.tenantId
  const body = (await req.json().catch(() => ({}))) as { provider?: unknown }
  if (body.provider === null) {
    await setActiveInstance(g.db, tenantId, 'invoicing', null)
    await logAudit(g.db, { tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'einvoicing.provider_off', entity: 'integration_instance', summary: 'Proveedor de facturación desactivado' })
    return NextResponse.json({ ok: true })
  }
  const def = typeof body.provider === 'string' ? getProviderDef('invoicing', body.provider) : undefined
  if (!def) return NextResponse.json({ error: 'Proveedor no disponible' }, { status: 400 })
  if (def.provider === 'simulado' && process.env.VERCEL_ENV === 'production') return NextResponse.json({ error: 'El proveedor simulado no se puede usar en producción.' }, { status: 400 })
  const existing = (await listInstances(g.db, tenantId, 'invoicing')).find((i) => i.provider === def.provider)
  const inst = existing ?? await createInstance(g.db, { tenantId, kind: 'invoicing', provider: def.provider, label: def.label, environment: 'test' })
  await setActiveInstance(g.db, tenantId, 'invoicing', inst.id)
  await logAudit(g.db, { tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'einvoicing.provider_on', entity: 'integration_instance', entityId: inst.id, summary: `Proveedor de facturación: ${def.label}` })
  return NextResponse.json({ ok: true })
}
