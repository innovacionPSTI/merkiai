/**
 * HU-151 · Solicitudes de habeas data atendidas por la tienda (cuando el cliente
 * escribe en vez de usar "Mi cuenta").
 *   GET  ?email=  → descarga JSON con los datos del cliente.
 *   POST { email, confirm: 'ELIMINAR' } → suprime/anonimiza (conserva pedidos y saldo).
 * Gated por la sección "clientes"; auditado.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { getCustomerDetailByEmail, exportCustomerData, eraseCustomerData, isEraseConfirmed, logAudit } from '@merkiai/database'

async function guard() {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'clientes')) return null
  return { user, db: getAdminDb(user.tenantId) }
}

export async function GET(req: NextRequest) {
  const g = await guard()
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const email = (new URL(req.url).searchParams.get('email') ?? '').trim().toLowerCase()
  const customer = email ? await getCustomerDetailByEmail(email, g.db) : null
  if (!customer) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })
  const data = await exportCustomerData(g.db, customer.id as string, email)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'privacy.export', entity: 'customer', entityId: customer.id as string, summary: 'Exportación de datos del cliente (solicitud de habeas data)' })
  return new Response(JSON.stringify(data, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="datos-cliente-${String(customer.id).slice(0, 8)}.json"`, 'Cache-Control': 'no-store' },
  })
}

export async function POST(req: NextRequest) {
  const g = await guard()
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await req.json().catch(() => ({}))
  const email = String(body.email ?? '').trim().toLowerCase()
  if (!isEraseConfirmed(body.confirm)) return NextResponse.json({ error: 'Confirma escribiendo ELIMINAR' }, { status: 400 })
  const customer = email ? await getCustomerDetailByEmail(email, g.db) : null
  if (!customer) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })
  const steps = await eraseCustomerData(g.db, customer.id as string, email)
  await logAudit(g.db, {
    tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'privacy.erase', entity: 'customer', entityId: customer.id as string,
    summary: 'Supresión de datos del cliente (solicitud de habeas data)', metadata: { steps: steps.map((s) => `${s.step}:${s.ok ? 'ok' : 'error'}`) },
  })
  return NextResponse.json({ ok: true, partial: steps.some((s) => !s.ok) })
}
