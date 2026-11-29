/**
 * E20 · HU-311 AC-2 · acciones administrativas sobre una membresía (auditadas):
 *   PATCH { action: 'suspend' | 'reactivate' | 'cancel' | 'cancel_at_period_end' | 'mark_paid', chargeId?, reason? }
 * El estado nunca se edita libre: cada acción es un evento de la máquina de estados.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import {
  getMembershipDetail, applyMembershipEvent, scheduleMembershipCancel, markChargePaidManually,
  recurringProviderFor, resolveActivePayment, logAudit, type MembershipEvent,
} from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

const EVENTS: Record<string, MembershipEvent> = { suspend: 'admin_suspend', reactivate: 'admin_reactivate', cancel: 'canceled' }

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const d = await getMembershipDetail(g.db, Number((await params).id))
  return d ? NextResponse.json(d) : NextResponse.json({ error: 'No encontrada' }, { status: 404 })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const id = Number((await params).id)
  const d = await getMembershipDetail(g.db, id)
  if (!d) return NextResponse.json({ error: 'No encontrada' }, { status: 404 })
  const body = await req.json().catch(() => ({})) as { action?: string; chargeId?: unknown; reason?: unknown }
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 300) : undefined
  const tenantId = g.user.tenantId
  let summary = ''

  // Cancelar una suscripción de la pasarela: primero allá (si no, seguiría cobrando).
  if ((body.action === 'cancel' || body.action === 'cancel_at_period_end') && d.membership.collection === 'subscription' && d.membership.providerRef) {
    const active = await resolveActivePayment(g.db, tenantId).catch(() => null)
    const provider = active ? recurringProviderFor(active.provider, active.credentials) : null
    try {
      if (!provider) throw new Error('sin proveedor')
      await provider.cancelSubscription(d.membership.providerRef)
    } catch {
      return NextResponse.json({ error: 'No se pudo cancelar la suscripción en la pasarela.' }, { status: 502 })
    }
  }

  if (body.action && EVENTS[body.action]) {
    const r = await applyMembershipEvent(g.db, tenantId, id, EVENTS[body.action], { actorEmail: g.user.email, data: { reason, source: 'panel' } })
    if (!r) return NextResponse.json({ error: 'Esa acción no aplica en el estado actual.' }, { status: 409 })
    summary = `${body.action === 'suspend' ? 'Suspendió' : body.action === 'reactivate' ? 'Reactivó' : 'Canceló'} la membresía de ${d.membership.customerEmail}`
  } else if (body.action === 'cancel_at_period_end') {
    await scheduleMembershipCancel(g.db, tenantId, id, g.user.email)
    summary = `Programó la cancelación de la membresía de ${d.membership.customerEmail}`
  } else if (body.action === 'mark_paid') {
    const chargeId = Number(body.chargeId)
    if (!d.charges.some((c) => c.id === chargeId)) return NextResponse.json({ error: 'Cuota no encontrada' }, { status: 404 })
    const r = await markChargePaidManually(g.db, tenantId, chargeId, g.user.email)
    if (r !== 'applied') return NextResponse.json({ error: r === 'duplicate' ? 'La cuota ya estaba pagada.' : 'No se pudo registrar el pago.' }, { status: 409 })
    summary = `Registró manualmente el pago de la cuota ${chargeId} de ${d.membership.customerEmail}`
  } else {
    return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
  }
  await logAudit(g.db, { tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: `membership.${body.action}`, entity: 'membership', entityId: id, summary }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
