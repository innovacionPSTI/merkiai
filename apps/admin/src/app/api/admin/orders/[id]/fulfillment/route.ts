/**
 * POST /api/admin/orders/[id]/fulfillment — HU-179
 * Reasigna la sede que despacha un pedido a domicilio (sin guía). Si el pedido
 * ya descontó inventario, la salida del ledger se mueve a la nueva sede.
 * Body: { location_id, force? } — `force` permite dejar la sede en negativo. Accesible por super_admin, admin y vendedor.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { findOrderById, reassignFulfillmentLocation, logAudit } from '@merkiai/database'

const ALLOWED = ['super_admin', 'admin', 'vendedor']

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAdminUser()
  if (!user) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!ALLOWED.includes(user.role)) return NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 })

  const { id } = await params
  const orderId = Number(id)
  const body = await req.json().catch(() => ({}))
  const locationId = Number(body.location_id)
  if (!Number.isInteger(orderId) || !Number.isInteger(locationId) || locationId <= 0) {
    return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  }

  const db = getAdminDb(user.tenantId)
  const { data: order } = await findOrderById(orderId, db, { columns: 'id, order_number' })
  if (!order) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })

  const r = await reassignFulfillmentLocation(db, order.order_number, locationId, { force: body.force === true })
  if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status })
  await logAudit(db, {
    tenantId: user.tenantId, actorEmail: user.email, actorRole: user.role,
    action: 'order.fulfillment_location', entity: 'order', entityId: order.order_number,
    summary: 'Sede de despacho reasignada', metadata: { location_id: locationId, ledger_moves: r.moved, forced: body.force === true },
  })
  return NextResponse.json({ ok: true, moved: r.moved })
}
