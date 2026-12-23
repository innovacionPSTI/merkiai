/**
 * E20 · HU-314 · Mis membresías (solo las del usuario autenticado, por su correo).
 *   GET  → membresías con cuotas y enlace de pago de la pendiente
 *   POST { id, action: 'cancel' } → cancela según la política del plan
 */
import { NextRequest, NextResponse } from 'next/server'
import { stackServerApp } from '@/stack'
import {
  getMembership, getMembershipPlan, scheduleMembershipCancel, applyMembershipEvent,
  recurringProviderFor, resolveActivePayment, logAudit, safeLog,
} from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'
import { notifyMembership } from '@/lib/membership-payments'
import { membershipsForAccount } from '@/lib/account-memberships'

export const dynamic = 'force-dynamic'

async function context() {
  const user = await stackServerApp.getUser()
  if (!user?.primaryEmail) return null
  const { tenantId } = await resolveTenant()
  return { tenantId, db: getMachineDb(tenantId), email: user.primaryEmail.trim().toLowerCase() }
}

export async function GET(req: NextRequest) {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  return NextResponse.json({ memberships: await membershipsForAccount(ctx.tenantId, ctx.email, (await canonicalSiteUrl(req))) })
}

export async function POST(req: NextRequest) {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await req.json().catch(() => ({})) as { id?: unknown; action?: unknown }
  const m = await getMembership(ctx.db, Number(body.id))
  // Propiedad: solo la membresía de SU correo (nunca la de otro cliente).
  if (!m || m.customerEmail !== ctx.email) return NextResponse.json({ error: 'No encontrada' }, { status: 404 })
  if (body.action !== 'cancel') return NextResponse.json({ error: 'Acción no válida' }, { status: 400 })
  const plan = await getMembershipPlan(ctx.db, { id: m.planId })
  if (!plan || plan.selfCancel === 'none') return NextResponse.json({ error: 'Para cancelar, comunícate con la tienda.' }, { status: 403 })
  if (m.status === 'ended' || m.cancelAtPeriodEnd) return NextResponse.json({ ok: true })

  // Suscripción de la pasarela: se cancela allá primero (si no, seguiría cobrando).
  if (m.collection === 'subscription' && m.providerRef) {
    try {
      const active = await resolveActivePayment(ctx.db, ctx.tenantId)
      const provider = active ? recurringProviderFor(active.provider, active.credentials) : null
      if (!provider) throw new Error('sin proveedor de suscripciones')
      await provider.cancelSubscription(m.providerRef)
    } catch (e) {
      safeLog('error', 'memberships.cancel', 'no se canceló la suscripción en la pasarela', { error: e instanceof Error ? e.message : String(e) })
      return NextResponse.json({ error: 'No pudimos cancelar en la pasarela. Intenta de nuevo o comunícate con la tienda.' }, { status: 502 })
    }
  }
  const immediate = plan.selfCancel === 'immediate' || !m.currentPeriodEnd || m.status === 'suspended'
  if (immediate) await applyMembershipEvent(ctx.db, ctx.tenantId, m.id, 'canceled', { actorEmail: ctx.email, data: { source: 'cliente' } })
  else await scheduleMembershipCancel(ctx.db, ctx.tenantId, m.id, ctx.email)
  await logAudit(ctx.db, { tenantId: ctx.tenantId, actorEmail: ctx.email, actorRole: 'cliente', action: 'membership.cancel', entity: 'membership', entityId: String(m.id), summary: `El cliente canceló ${plan.name}${immediate ? '' : ' al fin del periodo'}` }).catch(() => undefined)
  await notifyMembership(ctx.tenantId, 'canceled', m, plan, { site: (await canonicalSiteUrl(req)), periodEnd: immediate ? null : m.currentPeriodEnd })
  return NextResponse.json({ ok: true, immediate })
}
