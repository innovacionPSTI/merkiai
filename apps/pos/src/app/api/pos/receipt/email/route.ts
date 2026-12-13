/**
 * POST /api/pos/receipt/email { to, ticket, customerName?, receipt: string[], locale? }
 * HU-507 · envía el recibo de la caja por correo (plantilla «Recibo de compra en
 * tienda», editable). Límite por caja para que no se use como envío masivo.
 */
import { NextRequest, NextResponse } from 'next/server'
import { posSendReceiptEmail, checkRateLimit } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

const REASONS: Record<string, string> = {
  invalid: 'Revisa el correo.',
  no_email: 'La tienda no tiene configurado el envío de correos.',
  suppressed: 'El correo de recibos está desactivado en la tienda.',
  error: 'No se pudo enviar el correo; intenta de nuevo.',
}

export async function POST(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const rl = await checkRateLimit(a.db, { tenantId: a.device.tenantId, bucket: 'pos.receipt_email', ident: String(a.device.id), windowSecs: 3600, max: 60, lockSecs: 900 }).catch(() => null)
  if (!rl?.allowed) return posError(429, 'rate_limited', 'Demasiados envíos desde esta caja; espera un momento.')
  const b = (await req.json().catch(() => null)) as { to?: unknown; ticket?: unknown; customerName?: unknown; receipt?: unknown; locale?: unknown } | null
  const receipt = Array.isArray(b?.receipt) ? b.receipt.filter((x): x is string => typeof x === 'string') : []
  if (typeof b?.to !== 'string' || typeof b?.ticket !== 'string' || !receipt.length) return posError(400, 'invalid', REASONS.invalid)
  const r = await posSendReceiptEmail(a.db, a.device, {
    to: b.to, ticket: b.ticket, receipt, customerName: typeof b.customerName === 'string' ? b.customerName.slice(0, 80) : null,
    locale: typeof b.locale === 'string' ? b.locale.slice(0, 10) : null,
  }).catch(() => ({ ok: false as const, reason: 'error' as const }))
  if (!r.ok) return posError(r.reason === 'invalid' ? 400 : 409, r.reason, REASONS[r.reason])
  return NextResponse.json({ ok: true })
}
