import { NextRequest, NextResponse } from 'next/server'
import { getActiveInstance, verifySvixSignature, suppressionFromResendEvent, addSuppression } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { tryResolveTenantByHost } from '@/lib/tenant-context'

/**
 * HU-161 · Webhook de eventos de correo (Resend): rebotes permanentes y quejas
 * alimentan la lista de supresión de la tienda.
 *
 * URL: `https://<dominio-de-la-tienda>/api/webhooks/email` — el tenant sale del
 * HOST (cada tienda registra su propio webhook en su cuenta de Resend).
 * Autenticación: firma Svix con el «Signing secret» guardado en la instancia de
 * correo (`webhook_secret`). Fail-closed: sin secreto configurado o con firma
 * inválida → 401 y no se toca nada.
 */
export async function POST(req: NextRequest) {
  let body: string
  try { body = await req.text() } catch { return NextResponse.json({ error: 'Invalid body' }, { status: 400 }) }
  if (body.length > 256_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })

  const tenant = await tryResolveTenantByHost().catch(() => null)
  if (!tenant) return NextResponse.json({ error: 'Unknown store' }, { status: 404 })
  const db = getMachineDb(tenant.tenantId, 'email-webhook')

  const inst = await getActiveInstance(db, tenant.tenantId, 'email').catch(() => null)
  const secret = inst?.provider === 'resend' ? (inst.credentials as Record<string, string | undefined> | null)?.webhook_secret : undefined
  const ok = !!secret && verifySvixSignature({
    secret, body,
    id: req.headers.get('svix-id'), timestamp: req.headers.get('svix-timestamp'), signature: req.headers.get('svix-signature'),
  })
  if (!ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let evt: unknown
  try { evt = JSON.parse(body) } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }
  const action = suppressionFromResendEvent(evt)
  if (!action) return NextResponse.json({ ok: true, ignored: true })

  // Idempotente por diseño: el alta es un upsert por (tienda, correo); un reintento no duplica.
  let added = 0
  for (const email of action.emails.slice(0, 50)) {
    try {
      if (await addSuppression(db, tenant.tenantId, { email, reason: action.reason, source: 'webhook', detail: action.detail })) added++
    } catch (e) {
      console.warn('[webhook/email] no se pudo registrar la supresión:', (e as Error).message)
    }
  }
  return NextResponse.json({ ok: true, suppressed: added })
}
