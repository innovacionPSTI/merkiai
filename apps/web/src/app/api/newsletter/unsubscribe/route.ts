import { NextRequest, NextResponse } from 'next/server'
import { unsubscribeNewsletter, unsubscribeMarketingContact, isUnsubscribeToken } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { resolveTenant } from '@/lib/tenant-context'

/**
 * HU-163 · POST /api/newsletter/unsubscribe { token } — baja con el enlace personal
 * del boletín. Idempotente; propaga la baja a la plataforma externa activa
 * (Beehiiv, Mailchimp, Brevo) sin bloquear si falla. No revela si el token existe.
 */
export async function POST(req: NextRequest) {
  const b = ((await req.json().catch(() => null)) ?? {}) as { token?: unknown }
  if (!isUnsubscribeToken(b.token)) return NextResponse.json({ error: 'Enlace inválido' }, { status: 400 })
  try {
    const { tenantId } = await resolveTenant()
    const db = getMachineDb(tenantId)
    const email = await unsubscribeNewsletter(db, tenantId, { token: b.token }, 'site')
    if (email) await unsubscribeMarketingContact(db, tenantId, email)
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[newsletter/unsubscribe]', (e as Error).message)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
