import { NextRequest, NextResponse } from 'next/server'
import { getStoreConfig, saveCartSnapshot, sanitizeCartItems, isValidCartEmail, checkRateLimit } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { resolveTenant } from '@/lib/tenant-context'
import { getRequestLocale } from '@/lib/request-locale'

export const dynamic = 'force-dynamic'

/**
 * POST /api/cart/snapshot — HU-109 · foto del carrito para el recordatorio.
 *
 * El checkout la envía cuando el comprador ya escribió su correo. Solo se guarda
 * si la tienda activó el recordatorio. Los precios del navegador solo se usan
 * para el resumen del correo (nunca para cobrar: el checkout reprecia en servidor).
 * Rate limit por IP. Responde 204 aunque no se guarde (no revela configuración).
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; items?: unknown; currency?: unknown; name?: unknown }
  if (!isValidCartEmail(body.email)) return NextResponse.json({ error: 'Correo inválido' }, { status: 400 })

  try {
    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    const rl = await checkRateLimit(db, { tenantId, bucket: 'cart.snapshot', ident: ip, windowSecs: 60, max: 20, lockSecs: 300 })
    if (!rl.allowed) return NextResponse.json({ error: 'Demasiadas solicitudes' }, { status: 429 })

    const cfg = await getStoreConfig(db, tenantId)
    if (!cfg.abandoned_cart_enabled) return new NextResponse(null, { status: 204 })

    const locale = await getRequestLocale().then((r) => r.locale ?? r.defaultLocale).catch(() => null)
    await saveCartSnapshot(db, tenantId, {
      email: body.email,
      items: sanitizeCartItems(body.items),
      currency: typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : undefined,
      locale,
      customerName: typeof body.name === 'string' ? body.name.slice(0, 120) : null,
    })
    return new NextResponse(null, { status: 204 })
  } catch {
    // Mejor esfuerzo: nunca bloquea el checkout.
    return new NextResponse(null, { status: 204 })
  }
}
