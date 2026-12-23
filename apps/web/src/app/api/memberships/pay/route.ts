/**
 * POST /api/memberships/pay — E20 · HU-313 · pagar una cuota con el enlace firmado.
 * Form: c (cuota), s (firma). Recalcula todo en el servidor y redirige a la pasarela.
 */
import { NextRequest, NextResponse } from 'next/server'
import { verifyChargeLink, getCharge, getMembership, getMembershipPlan, checkRateLimit } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'
import { chargePaymentUrl } from '@/lib/membership-payments'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null)
  const chargeId = Number(form?.get('c'))
  const sig = String(form?.get('s') ?? '')
  const site = (await canonicalSiteUrl(req))
  const back = (error?: string) => NextResponse.redirect(`${site}/membresias/pagar?c=${chargeId}&s=${encodeURIComponent(sig)}${error ? `&error=${encodeURIComponent(error)}` : ''}`, 303)

  const { tenantId } = await resolveTenant()
  if (!verifyChargeLink(tenantId, chargeId, sig, process.env.INTERNAL_API_SECRET)) return NextResponse.json({ error: 'Enlace no válido' }, { status: 403 })
  const db = getMachineDb(tenantId)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const rl = await checkRateLimit(db, { tenantId, bucket: 'memberships.pay', ident: ip, windowSecs: 60, max: 10, lockSecs: 300 })
  if (!rl.allowed) return back('Demasiados intentos. Espera unos minutos e intenta de nuevo.')

  const charge = await getCharge(db, chargeId)
  if (!charge || charge.status !== 'pending') return back()
  const membership = await getMembership(db, charge.membershipId)
  const plan = membership ? await getMembershipPlan(db, { id: membership.planId }) : null
  if (!membership || !plan || membership.status === 'ended') return back()
  try {
    const url = await chargePaymentUrl({ tenantId, site, charge, membership, plan, returnUrl: `${site}/membresias/estado?plan=${encodeURIComponent(plan.slug)}` })
    return NextResponse.redirect(url, 303)
  } catch (e) {
    console.error('[memberships/pay]', e instanceof Error ? e.message : e)
    return back('No se pudo iniciar el pago. Intenta de nuevo en unos minutos.')
  }
}
