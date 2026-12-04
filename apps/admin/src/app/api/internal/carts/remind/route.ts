/**
 * POST /api/internal/carts/remind — HU-109 · recordatorio de carrito abandonado.
 *
 * Lo dispara cada hora la consola (server-to-server). Por cada tienda con el
 * recordatorio activo: busca carritos sin actividad más allá de su umbral y sin
 * pedido, envía UN correo con el enlace de recuperación y lo marca recordado.
 * Tenants: descubiertos en la BD compartida + los dedicados que envía la consola
 * (HU-438); cada uno se opera con `getAdminDb` (fábrica → su base).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import {
  createServerClient, getStoreConfig, listTenantsWithOpenCarts, listCartsToRemind, markCartReminded,
  expireStaleCarts, cartItemsSummary, resolveEmailConfig, sendTemplatedEmail, recordEmail, safeLog,
} from '@merkiai/database'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'
import { resolveStoreBaseUrl } from '@/lib/store-url'

export const dynamic = 'force-dynamic'

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []
  let tenants: string[]
  try {
    tenants = [...new Set([...(await listTenantsWithOpenCarts(createServerClient())), ...dedicated])]
  } catch (e) {
    return NextResponse.json({ error: 'list_failed', detail: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }

  const summary = { tenants: tenants.length, reminded: 0, skipped: 0, errors: 0 }
  for (const tenantId of tenants) {
    try {
      const db = getAdminDb(tenantId, 'carritos-cron')
      await expireStaleCarts(db, 30)
      const cfg = await getStoreConfig(db, tenantId)
      if (!cfg.abandoned_cart_enabled) continue
      const carts = await listCartsToRemind(db, cfg.abandoned_cart_delay_hours)
      if (!carts.length) continue
      const ec = await resolveEmailConfig(db, tenantId, { purpose: 'marketing' }).catch(() => null)
      const base = await resolveStoreBaseUrl(tenantId)
      if (!ec || !base) { summary.skipped += carts.length; continue }
      const config = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials }

      for (const cart of carts) {
        const recovery = `${base}/carrito/recuperar?t=${encodeURIComponent(cart.token)}`
        try {
          const r = await sendTemplatedEmail(db, {
            tenantId, type: 'cart.abandoned', to: cart.email, locale: cart.locale ?? undefined,
            vars: {
              customer_name: cart.customerName ?? '',
              items_summary: cartItemsSummary(cart.items),
              recovery_url: recovery,
              unsubscribe_url: `${recovery}&baja=1`,
            },
          }, config)
          // Se marca aunque la plantilla esté silenciada: nunca se reintenta en bucle.
          await markCartReminded(db, cart.id)
          await recordEmail(db, { tenantId, to: cart.email, type: 'cart.abandoned', provider: ec.provider, status: r.status === 'sent' ? 'sent' : 'suppressed', entity: cart.id })
          if (r.status === 'sent') summary.reminded++
          else summary.skipped++
        } catch (e) {
          summary.errors++
          await recordEmail(db, { tenantId, to: cart.email, type: 'cart.abandoned', status: 'failed', entity: cart.id, error: e instanceof Error ? e.message : String(e) }).catch(() => {})
        }
      }
    } catch (e) {
      summary.errors++
      safeLog('error', 'carts.remind', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(summary)
})
