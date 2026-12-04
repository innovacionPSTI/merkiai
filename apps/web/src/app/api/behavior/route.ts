/**
 * POST /api/behavior — HU-136 · eventos de comportamiento (vista, búsqueda,
 * agregar al carrito, compra). Responde 204 siempre: medir nunca genera errores.
 *
 * - Solo con consentimiento de ANALÍTICA (cookie `mk_consent`, lo valida el servidor).
 * - Sesión anónima en la cookie `mk_sid` (id aleatorio, httpOnly), creada aquí.
 * - Con sesión iniciada, el evento queda asociado al cliente.
 * - La compra NO la declara el navegador: se registra solo si el pedido está
 *   aprobado en la base (lo comprueba el servidor).
 *   Body: { events: [{ type, productId?, categoryId?, query?, quantity? }] } | { purchase: 'ORD-…' }
 */
import { randomBytes } from 'crypto'
import { NextRequest } from 'next/server'
import { sanitizeBehaviorEvent, recordBehaviorEvents, recordPurchaseEvents, isValidSessionId, findCustomerIdByStackId, MAX_EVENTS_PER_BATCH, type BehaviorEventInput } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { resolveTenant } from '@/lib/tenant-context'
import { stackServerApp } from '@/stack'
import { parseConsent, allows } from '@/lib/consent'

const SESSION_COOKIE = 'mk_sid'
const SESSION_MAX_AGE = 60 * 60 * 24 * 365

export async function POST(req: NextRequest) {
  const res = new Response(null, { status: 204 })
  try {
    const consent = parseConsent(req.cookies.get('mk_consent')?.value)
    if (!allows(consent, 'analytics')) return res
    const text = await req.text()
    if (!text || text.length > 4096) return res
    const body = JSON.parse(text) as { events?: unknown[]; purchase?: unknown }

    let sid = req.cookies.get(SESSION_COOKIE)?.value
    if (!isValidSessionId(sid)) {
      sid = randomBytes(18).toString('base64url')
      res.headers.append('set-cookie', `${SESSION_COOKIE}=${sid}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; SameSite=Lax${req.nextUrl.protocol === 'https:' ? '; Secure' : ''}`)
    }

    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)

    if (typeof body.purchase === 'string' && /^[A-Za-z0-9_-]{3,40}$/.test(body.purchase)) {
      await recordPurchaseEvents(db, tenantId, sid, body.purchase)
      return res
    }

    const events = (Array.isArray(body.events) ? body.events : []).slice(0, MAX_EVENTS_PER_BATCH)
      .map(sanitizeBehaviorEvent).filter((e): e is BehaviorEventInput => e !== null)
    if (!events.length) return res
    const user = await stackServerApp.getUser().catch(() => null)
    const customerId = user ? await findCustomerIdByStackId(user.id, db, tenantId).catch(() => null) : null
    await recordBehaviorEvents(db, tenantId, sid, customerId, events)
  } catch { /* tenant no resuelto, JSON inválido, BD caída: se descarta */ }
  return res
}
