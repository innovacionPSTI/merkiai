import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listInstances } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'

/**
 * Verifica las credenciales de UNA instancia de pago (ADR-004 · HU-276/273).
 * Ping autenticado por proveedor para detectar llaves inválidas antes de cobrar.
 * No expone secretos; devuelve { ok, supported, detail }.
 */
export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (adminUser.role !== 'super_admin' && adminUser.role !== 'admin') return NextResponse.json({ error: 'Solo un administrador puede gestionar integraciones.' }, { status: 403 })
  const { id } = await req.json().catch(() => ({})) as { id?: string }
  const list = await listInstances(getAdminDb(adminUser.tenantId), adminUser.tenantId, 'payment').catch(() => [])
  const inst = list.find((i) => i.id === id)
  if (!inst) return NextResponse.json({ ok: false, supported: true, detail: 'medio de pago no encontrado' })
  const c = inst.credentials as Record<string, string | undefined>

  try {
    if (inst.provider === 'wompi') {
      const pub = c.public_key
      if (!pub) return NextResponse.json({ ok: false, supported: true, detail: 'falta la llave pública' })
      const base = pub.startsWith('pub_test_') ? 'https://sandbox.wompi.co' : 'https://production.wompi.co'
      const mr = await fetch(`${base}/v1/merchants/${encodeURIComponent(pub)}`)
      if (!mr.ok) return NextResponse.json({ ok: false, supported: true, detail: 'la llave pública no es válida para el entorno' })
      if (c.private_key) {
        const tr = await fetch(`${base}/v1/transactions`, { headers: { Authorization: `Bearer ${c.private_key}` } })
        if (tr.status === 401 || tr.status === 403) return NextResponse.json({ ok: false, supported: true, detail: 'la llave privada no es válida' })
      }
      return NextResponse.json({ ok: true, supported: true, detail: 'llaves válidas (la integridad se confirma en el primer pago)' })
    }
    if (inst.provider === 'mercadopago') {
      if (!c.access_token) return NextResponse.json({ ok: false, supported: true, detail: 'falta el access token' })
      const r = await fetch('https://api.mercadopago.com/users/me', { headers: { Authorization: `Bearer ${c.access_token}` } })
      return NextResponse.json(r.ok ? { ok: true, supported: true } : { ok: false, supported: true, detail: 'el access token no es válido' })
    }
    if (inst.provider === 'paypal') {
      // HU-108 · token OAuth (no mueve dinero) + webhook_id obligatorio.
      if (!c.client_id || !c.client_secret) return NextResponse.json({ ok: false, supported: true, detail: 'faltan el client id o el secret' })
      const base = (c.environment ?? '').trim().toLowerCase() === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'
      const r = await fetch(`${base}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${c.client_id}:${c.client_secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' })
      if (!r.ok) return NextResponse.json({ ok: false, supported: true, detail: 'las credenciales no son válidas para el entorno' })
      if (!c.webhook_id) return NextResponse.json({ ok: false, supported: true, detail: 'falta el Webhook ID' })
      return NextResponse.json({ ok: true, supported: true, detail: 'credenciales válidas' })
    }
    if (inst.provider === 'stripe') {
      // HU-108 · GET /v1/balance responde 401 con una llave inválida (no mueve dinero).
      if (!c.secret_key) return NextResponse.json({ ok: false, supported: true, detail: 'falta la llave secreta' })
      const r = await fetch('https://api.stripe.com/v1/balance', { headers: { Authorization: `Bearer ${c.secret_key}` } })
      if (r.status === 401) return NextResponse.json({ ok: false, supported: true, detail: 'la llave secreta no es válida' })
      if (!c.webhook_secret?.startsWith('whsec_')) return NextResponse.json({ ok: false, supported: true, detail: 'falta el secreto del webhook (whsec_…)' })
      return NextResponse.json({ ok: true, supported: true, detail: r.ok ? 'llave válida' : 'llave válida (sin permiso de saldo: revisa que tenga Checkout y Refunds)' })
    }
    if (inst.provider === 'payzen') {
      // Charge/SDKTest: eco autenticado (Basic shopId:password) → valida usuario y contraseña.
      if (!c.shop_id || !c.password) return NextResponse.json({ ok: false, supported: true, detail: 'faltan el identificador de tienda o la contraseña' })
      const r = await fetch('https://api.payzen.lat/api-payment/V4/Charge/SDKTest', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${c.shop_id}:${c.password}`).toString('base64'), 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: 'merkiai' }),
      })
      const d = await r.json().catch(() => null) as { status?: string } | null
      return NextResponse.json(r.ok && d?.status === 'SUCCESS'
        ? { ok: true, supported: true, detail: 'credenciales válidas' }
        : { ok: false, supported: true, detail: 'el identificador o la contraseña no son válidos' })
    }
    return NextResponse.json({ ok: false, supported: false, detail: 'verificación automática no disponible' })
  } catch (err) {
    console.error('[payment-instances/verify]', err)
    return NextResponse.json({ ok: false, supported: true, detail: 'no se pudo contactar a la pasarela' })
  }
}
