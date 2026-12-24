import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { getMarketingWebhookToken, parseNewsletterUnsubscribe, unsubscribeNewsletter } from '@merkiai/database'
import { getMachineDb } from '@/lib/machine-db'
import { tryResolveTenantByHost } from '@/lib/tenant-context'

/**
 * HU-163 · Bajas hechas en la plataforma de newsletter (Mailchimp, Beehiiv, Brevo)
 * → se reflejan en el sitio (AC-3, ambos sentidos).
 *
 * URL: `https://<dominio-de-la-tienda>/api/webhooks/newsletter?token=<token>` — el
 * tenant sale del host y el token es el «Token del webhook de bajas» de la
 * instancia de marketing (comparación en tiempo constante; sin token → 401).
 * Mailchimp valida la URL con un GET: responde 200 si el token es correcto.
 */
function tokenOk(expected: string | null, got: string | null): boolean {
  if (!expected || !got) return false
  const a = Buffer.from(expected), b = Buffer.from(got)
  return a.length === b.length && timingSafeEqual(a, b)
}

async function auth(req: NextRequest) {
  const tenant = await tryResolveTenantByHost().catch(() => null)
  if (!tenant) return null
  const db = getMachineDb(tenant.tenantId, 'newsletter-webhook')
  return tokenOk(await getMarketingWebhookToken(db, tenant.tenantId), req.nextUrl.searchParams.get('token')) ? { db, tenantId: tenant.tenantId } : null
}

export async function GET(req: NextRequest) {
  return (await auth(req)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

export async function POST(req: NextRequest) {
  const a = await auth(req)
  if (!a) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.text().catch(() => '')
  if (body.length > 64_000) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  const email = parseNewsletterUnsubscribe(req.headers.get('content-type') ?? '', body)
  if (!email) return NextResponse.json({ ok: true, ignored: true })
  try {
    await unsubscribeNewsletter(a.db, a.tenantId, { email }, 'provider')
  } catch (e) {
    console.warn('[webhook/newsletter]', (e as Error).message)
  }
  return NextResponse.json({ ok: true })
}
