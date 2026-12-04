/**
 * HU-175 · Dominio remitente de una configuración de correo de la tienda.
 *   POST { id, action?: 'check' | 'verify' | 'create' } → DomainCheck
 * `create` solo aplica a proveedores con API de dominios (Resend) y usa la llave
 * de la propia tienda. Solo administradores.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listInstances, logAudit } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { runDomainCheck, type DomainAction } from '@/lib/email-domain-check'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const u = await getAdminUser()
  if (!u) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (u.role !== 'super_admin' && u.role !== 'admin') {
    return NextResponse.json({ error: 'Solo un administrador puede gestionar integraciones.' }, { status: 403 })
  }
  const { id, action } = (await req.json().catch(() => ({}))) as { id?: string; action?: string }
  const act: DomainAction = action === 'verify' || action === 'create' ? action : 'check'
  const db = getAdminDb(u.tenantId)
  const inst = (await listInstances(db, u.tenantId, 'email').catch(() => [])).find((i) => i.id === id)
  if (!inst) return NextResponse.json({ error: 'Configuración no encontrada' }, { status: 404 })
  const result = await runDomainCheck(db, u.tenantId, inst, act)
  if (act === 'create') {
    await logAudit(db, { tenantId: u.tenantId, actorEmail: u.email, actorRole: u.role, action: 'email_domain.create', entity: 'integration_instance', entityId: inst.id, summary: result.domain })
  }
  return NextResponse.json({ check: result })
}
