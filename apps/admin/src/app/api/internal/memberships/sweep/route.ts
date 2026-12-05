/**
 * POST /api/internal/memberships/sweep — E20 · HU-313 · cobranza diaria de membresías.
 *
 * La dispara el cron de la consola (server-to-server). Por cada tienda con
 * membresías vivas: crea las cuotas próximas a vencer y envía su enlace de pago,
 * pasa a mora / recuerda / suspende las vencidas y termina las canceladas al fin
 * del periodo (planBillingActions). Tenants: los descubiertos en la BD compartida
 * (solo `tenant_id`) + los dedicados que envía la consola (HU-438).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, listTenantsWithMemberships, runMembershipBilling, signChargeLink, membershipEmail, resolveEmailConfig, sendRawEmail, recordEmail, safeLog } from '@merkiai/database'
import { formatMoney } from '@merkiai/i18n'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'
import { resolveStoreBaseUrl } from '@/lib/store-url'

export const dynamic = 'force-dynamic'

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []
  const tenants = [...new Set([...(await listTenantsWithMemberships(createServerClient())), ...dedicated])]
  const secret = process.env.INTERNAL_API_SECRET
  const summary = { tenants: tenants.length, actions: 0, emails: 0, errors: 0 }

  for (const tenantId of tenants) {
    try {
      const db = getAdminDb(tenantId, 'membresias-cron')
      const { actions, notices } = await runMembershipBilling(db, tenantId)
      summary.actions += actions
      if (!notices.length) continue
      const ec = await resolveEmailConfig(db, tenantId).catch(() => null)
      const base = await resolveStoreBaseUrl(tenantId)
      if (!ec) continue
      const config = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName ?? undefined, emailProvider: ec.provider, credentials: ec.credentials }
      for (const n of notices) {
        const payUrl = base && secret && n.charge && n.charge.status === 'pending'
          ? `${base}/membresias/pagar?c=${n.charge.id}&s=${encodeURIComponent(signChargeLink(tenantId, n.charge.id, secret))}` : null
        const mail = membershipEmail(n.kind, {
          storeName: ec.storeName ?? '', customerName: n.membership.customerName, planName: n.plan.name,
          amount: n.charge?.amount ?? n.plan.amount, dueAt: n.charge?.dueAt, periodEnd: n.membership.currentPeriodEnd,
          payUrl, accountUrl: base ? `${base}/account` : null, money: (v) => formatMoney(v, { currency: n.plan.currency }),
        })
        try {
          await sendRawEmail(config, { to: n.membership.customerEmail, ...mail })
          await recordEmail(db, { tenantId, to: n.membership.customerEmail, type: `membership.${n.kind}`, provider: ec.provider, status: 'sent', entity: String(n.membership.id) }).catch(() => undefined)
          summary.emails++
        } catch (e) {
          summary.errors++
          await recordEmail(db, { tenantId, to: n.membership.customerEmail, type: `membership.${n.kind}`, status: 'failed', entity: String(n.membership.id), error: e instanceof Error ? e.message : String(e) }).catch(() => undefined)
        }
      }
    } catch (e) {
      summary.errors++
      safeLog('error', 'memberships.sweep', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(summary)
})
