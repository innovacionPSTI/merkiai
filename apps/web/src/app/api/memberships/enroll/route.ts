/**
 * POST /api/memberships/enroll — E20 · HU-312 · inscripción a un plan.
 * Body: { plan, name, email, consent, idempotency_key?, marketing_opt_in? }
 *
 * Server-authoritative: monto y periodicidad salen del plan en la BD. Según la
 * pasarela activa:
 *  - suscripción (Mercado Pago) → crea la suscripción y devuelve la URL de su checkout;
 *  - cobro por enlace → crea la cuota 1 y devuelve la URL de la pasarela;
 *  - con prueba gratis (enlace) → queda «en prueba» y la cuota llega por correo.
 * Idempotente por `idempotency_key` (un reintento no duplica membresía ni cuota).
 */
import { NextRequest, NextResponse } from 'next/server'
import { UTM_COOKIE } from '@merkiai/database/attribution'
import {
  checkRateLimit, getMembershipPlan, createMembership, resolveActivePayment, effectiveCollection, recurringProviderFor,
  subscriptionReference, setMembershipProviderRef, resolveAttribution, parseUtmCookie, syncMarketingContact, reportError,
} from '@merkiai/database'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'
import { hydrateManagedPayment } from '@/lib/merkiai-pagos'
import { chargePaymentUrl, notifyMembership } from '@/lib/membership-payments'

export const dynamic = 'force-dynamic'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export async function POST(req: NextRequest) {
  let tenantId = ''
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const { tenantId: tid, entitlements } = await resolveTenant()
    tenantId = tid
    if (!resolveFeature(entitlements, FEATURES.MEMBERSHIPS)) return NextResponse.json({ error: 'Las inscripciones no están disponibles en esta tienda.' }, { status: 403 })
    const db = getMachineDb(tenantId)
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = await checkRateLimit(db, { tenantId, bucket: 'memberships.enroll', ident: ip, windowSecs: 600, max: 10, lockSecs: 1800 })
    if (!rl.allowed) return NextResponse.json({ error: 'Demasiados intentos. Intenta más tarde.' }, { status: 429 })

    const plan = await getMembershipPlan(db, { slug: String(body.plan ?? '') })
    if (!plan || !plan.active) return NextResponse.json({ error: 'Este plan no está disponible.' }, { status: 404 })
    const email = String(body.email ?? '').trim().toLowerCase()
    const name = String(body.name ?? '').trim().slice(0, 120)
    const fieldErrors: Record<string, string> = {}
    if (name.length < 2) fieldErrors.name = 'Escribe tu nombre.'
    if (!EMAIL_RE.test(email)) fieldErrors.email = 'Escribe un correo válido.'
    if (body.consent !== true) fieldErrors.consent = 'Obligatorio'
    if (Object.keys(fieldErrors).length) return NextResponse.json({ error: 'Revisa los campos marcados.', fieldErrors }, { status: 422 })

    let active
    try { active = await hydrateManagedPayment(await resolveActivePayment(db, tenantId), tenantId) } catch { active = null }
    const mode = effectiveCollection(plan.collection, active?.provider)
    if (!active || mode === 'none') return NextResponse.json({ error: 'Esta tienda aún no tiene habilitado el pago en línea de cuotas.' }, { status: 503 })

    const site = (await canonicalSiteUrl(req))
    const utm = resolveAttribution(null, parseUtmCookie(req.cookies.get(UTM_COOKIE)?.value))
    const key = typeof body.idempotency_key === 'string' ? body.idempotency_key : null
    const { membership, charge, reused } = await createMembership(db, tenantId, {
      plan: { ...plan, collection: mode }, email, name, idempotencyKey: key, utm, provider: active.provider,
    })
    if (!reused && body.marketing_opt_in === true) {
      await syncMarketingContact(db, tenantId, 'customer', { email, name, attributes: { MERKIAI_SOURCE: plan.name } })
    }
    const statusUrl = `${site}/membresias/estado?plan=${encodeURIComponent(plan.slug)}`

    if (mode === 'subscription') {
      const provider = recurringProviderFor(active.provider, active.credentials)
      if (!provider) return NextResponse.json({ error: 'La pasarela no admite suscripciones.' }, { status: 503 })
      const sub = await provider.createSubscription({
        reason: plan.name, externalReference: subscriptionReference(membership.id), payerEmail: email,
        amount: plan.amount, currency: plan.currency, intervalUnit: plan.intervalUnit, intervalCount: plan.intervalCount,
        installments: plan.installments, trialDays: plan.trialDays, backUrl: statusUrl,
      })
      await setMembershipProviderRef(db, membership.id, active.provider, sub.providerRef)
      return NextResponse.json({ redirect: sub.redirectUrl })
    }

    if (!charge) {
      // Prueba gratis por enlace: queda en prueba; la cuota 1 la crea la cobranza antes de que termine.
      if (!reused) await notifyMembership(tenantId, 'welcome', membership, plan, { site })
      return NextResponse.json({ trial: true, until: membership.currentPeriodEnd })
    }
    const url = await chargePaymentUrl({ tenantId, site, charge, membership, plan, returnUrl: statusUrl })
    return NextResponse.json({ redirect: url })
  } catch (e) {
    reportError(e, { scope: 'memberships.enroll', tenantId: tenantId || undefined })
    return NextResponse.json({ error: 'No pudimos completar la inscripción. Intenta de nuevo.' }, { status: 500 })
  }
}
