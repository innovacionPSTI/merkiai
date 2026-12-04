/**
 * E20 · HU-312/313 · Cobro de cuotas de membresía con la pasarela de la tienda.
 *
 * - `chargePaymentUrl`: URL de la pasarela activa para pagar UNA cuota (redirección,
 *   SAQ A). Referencia `MEM-<cuota>-<ts>`.
 * - `handleMembershipWebhook`: lo llaman los webhooks de pago cuando la referencia es
 *   `MEM-…` (cuota por enlace) o `MEMS-…` (cobro de una suscripción de la pasarela).
 *   Idempotente por transacción; el estado de la membresía lo mueve el evento.
 */
import { NextResponse } from 'next/server'
import {
  resolveActivePayment, gatewayFromInstance, chargePaymentReference, parseChargeReference, parseSubscriptionReference,
  getCharge, getMembership, getMembershipPlan, markChargePaid, recordSubscriptionPayment, signChargeLink,
  resolveEmailConfig, sendRawEmail, membershipEmail, safeLog,
  recurringProviderFor, findMembershipByProviderRef, setMembershipProviderRef, applyMembershipEvent,
  type MembershipCharge, type Membership, type MembershipPlan, type MembershipMailKind,
} from '@merkiai/database'
import { formatMoney } from '@merkiai/i18n'
import { getMachineDb } from './machine-db'
import { hydrateManagedPayment, gatewayMethod } from './merkiai-pagos'

export const isMembershipReference = (ref: string | null | undefined) => !!(parseChargeReference(ref) || parseSubscriptionReference(ref))

/** Enlace firmado para pagar una cuota (correos y Mi cuenta). */
export function chargePayLink(site: string, tenantId: string, chargeId: number): string | null {
  const secret = process.env.INTERNAL_API_SECRET
  if (!secret) return null
  return `${site}/membresias/pagar?c=${chargeId}&s=${encodeURIComponent(signChargeLink(tenantId, chargeId, secret))}`
}

/** URL de la pasarela activa para pagar la cuota. Lanza si no hay pago en línea disponible. */
export async function chargePaymentUrl(input: {
  tenantId: string; site: string; charge: MembershipCharge; membership: Membership; plan: MembershipPlan; returnUrl: string
}): Promise<string> {
  const db = getMachineDb(input.tenantId)
  const active = await hydrateManagedPayment(await resolveActivePayment(db, input.tenantId), input.tenantId)
  if (!active || active.provider === 'tucompra') throw new Error('no_online_payment')
  const gateway = gatewayFromInstance(active.provider, active.credentials, active.settings)
  const decimals = input.charge.currency === 'COP' ? 0 : 2
  const amount = Number(input.charge.amount.toFixed(decimals))
  return gateway.createPaymentUrl({
    orderNumber: chargePaymentReference(input.charge.id),
    amountInCents: Math.round(amount * 100),
    currency: input.charge.currency as 'COP',
    customerEmail: input.membership.customerEmail,
    customerName: input.membership.customerName ?? 'Cliente',
    items: [{ id: `MEM-${input.charge.id}`, title: `${input.plan.name} · cuota ${input.charge.cycle}`, quantity: 1, unit_price: amount }],
    redirectUrl: input.returnUrl,
    webhookUrl: `${input.site}/api/webhooks/${gatewayMethod(active.provider)}`,
  })
}

/** Aviso por correo de la membresía (best-effort; nunca lanza). */
export async function notifyMembership(tenantId: string, kind: MembershipMailKind, m: Membership, plan: MembershipPlan, extra: { charge?: MembershipCharge | null; site?: string | null; periodEnd?: string | null } = {}): Promise<void> {
  try {
    const db = getMachineDb(tenantId)
    const ec = await resolveEmailConfig(db, tenantId).catch(() => null)
    if (!ec) return
    const payUrl = extra.site && extra.charge && extra.charge.status === 'pending' ? chargePayLink(extra.site, tenantId, extra.charge.id) : null
    const mail = membershipEmail(kind, {
      storeName: ec.storeName ?? '', customerName: m.customerName, planName: plan.name, amount: extra.charge?.amount ?? plan.amount,
      dueAt: extra.charge?.dueAt, periodEnd: extra.periodEnd ?? m.currentPeriodEnd, payUrl,
      accountUrl: extra.site ? `${extra.site}/account` : null, money: (n) => formatMoney(n, { currency: plan.currency }),
    })
    await sendRawEmail({ apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName ?? undefined, emailProvider: ec.provider, credentials: ec.credentials }, { to: m.customerEmail, ...mail })
  } catch (e) {
    safeLog('warn', 'memberships.notify', 'no se pudo enviar el aviso', { kind, error: e instanceof Error ? e.message : String(e) })
  }
}

export async function handleMembershipWebhook(input: {
  tenantId: string; provider: string; reference: string; approved: boolean; paymentId?: string | null; amount?: number | null; site?: string | null
}): Promise<NextResponse> {
  const db = getMachineDb(input.tenantId)
  const charge = parseChargeReference(input.reference)
  const sub = parseSubscriptionReference(input.reference)
  try {
    if (charge) {
      // Un rechazo no cambia nada: la cuota sigue pendiente y la cobranza (HU-313) recuerda.
      if (!input.approved) return NextResponse.json({ ok: true, membership: 'not_approved' })
      const r = await markChargePaid(db, input.tenantId, charge.chargeId, { provider: input.provider, providerRef: input.paymentId ?? input.reference, amount: input.amount ?? null })
      if (r === 'amount_mismatch') safeLog('warn', `webhook.${input.provider}`, 'monto de cuota menor al esperado; no se aplica', { chargeId: charge.chargeId })
      if (r === 'applied') {
        const c = await getCharge(db, charge.chargeId)
        const m = c ? await getMembership(db, c.membershipId) : null
        const plan = m ? await getMembershipPlan(db, { id: m.planId }) : null
        if (m && plan) await notifyMembership(input.tenantId, 'receipt', m, plan, { charge: c, site: input.site })
      }
      return NextResponse.json({ ok: true, membership: r })
    }
    if (sub) {
      const r = await recordSubscriptionPayment(db, input.tenantId, sub.membershipId, {
        provider: input.provider, paymentId: input.paymentId ?? input.reference, approved: input.approved, amount: input.amount ?? null,
      })
      if (r === 'applied') {
        const m = await getMembership(db, sub.membershipId)
        const plan = m ? await getMembershipPlan(db, { id: m.planId }) : null
        if (m && plan) await notifyMembership(input.tenantId, 'receipt', m, plan, { site: input.site })
      }
      return NextResponse.json({ ok: true, membership: r })
    }
    return NextResponse.json({ ok: true, ignored: true })
  } catch (e) {
    safeLog('error', `webhook.${input.provider}`, 'no se aplicó el pago de membresía', { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ error: 'membership_failed' }, { status: 500 }) // la pasarela reintenta
  }
}

/**
 * Mercado Pago · notificación `subscription_preapproval`: sincroniza el estado de la
 * suscripción (autorizada → prueba/espera de cobro; pausada → suspendida; cancelada → terminada).
 * Los COBROS llegan como notificaciones `payment` con referencia `MEMS-…`.
 */
export async function handleMercadoPagoPreapproval(input: { tenantId: string; accessToken: string; preapprovalId: string; site?: string | null; doFetch?: typeof fetch }): Promise<NextResponse> {
  const db = getMachineDb(input.tenantId)
  try {
    const provider = recurringProviderFor('mercadopago', { access_token: input.accessToken }, input.doFetch)!
    const sub = await provider.getSubscription(input.preapprovalId)
    const ref = parseSubscriptionReference(sub.externalReference)
    const m = (await findMembershipByProviderRef(db, input.preapprovalId)) ?? (ref ? await getMembership(db, ref.membershipId) : null)
    if (!m) return NextResponse.json({ ok: true, membership: 'not_found' })
    if (!m.providerRef) await setMembershipProviderRef(db, m.id, 'mercadopago', input.preapprovalId)
    const plan = await getMembershipPlan(db, { id: m.planId })
    const eventId = `mercadopago:pre:${input.preapprovalId}:${sub.status}`
    let r: Awaited<ReturnType<typeof applyMembershipEvent>> = null
    if (sub.status === 'authorized' && m.status === 'pending' && plan && plan.trialDays > 0) {
      r = await applyMembershipEvent(db, input.tenantId, m.id, 'trial_started', { providerEventId: eventId, plan })
      if (r?.changed && plan) await notifyMembership(input.tenantId, 'welcome', m, plan, { site: input.site, periodEnd: new Date(Date.now() + plan.trialDays * 86_400_000).toISOString() })
    } else if (sub.status === 'paused') {
      r = await applyMembershipEvent(db, input.tenantId, m.id, 'admin_suspend', { providerEventId: eventId, data: { source: 'mercadopago' } })
    } else if (sub.status === 'cancelled') {
      r = await applyMembershipEvent(db, input.tenantId, m.id, 'canceled', { providerEventId: eventId, data: { source: 'mercadopago' } })
    }
    return NextResponse.json({ ok: true, membership: r?.status ?? m.status })
  } catch (e) {
    safeLog('error', 'webhook.mercadopago', 'no se sincronizó la suscripción', { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ error: 'preapproval_failed' }, { status: 500 })
  }
}
