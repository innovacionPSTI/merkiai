/**
 * E8/E29 · HU-527 · Preferencias de comunicación del cliente («Mi cuenta → Comunicaciones»).
 *   GET → canales que la tienda usa con su estado vigente.
 *   PUT { channel, granted } → cambia un canal; queda en el historial con origen «cuenta».
 * Solo el propio usuario autenticado; tenant por host. Boletín: suscribe o da de
 * baja (y lo propaga al email-marketing). WhatsApp/SMS: solo si la tienda tiene
 * un canal activo y su plan lo incluye.
 */
import { NextRequest, NextResponse } from 'next/server'
import { stackServerApp } from '@/stack'
import {
  getCustomerConsents, recordConsent, isNewsletterActive, subscribeNewsletter, unsubscribeNewsletter,
  syncMarketingContact, unsubscribeMarketingContact, getActiveMessagingChannel, isConsentChannel, type ConsentChannel,
} from '@merkiai/database'
import { featureAllowed, FEATURES } from '@merkiai/tenancy'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'

export const dynamic = 'force-dynamic'

async function context() {
  const user = await stackServerApp.getUser()
  if (!user?.primaryEmail) return null
  const { tenantId, entitlements } = await resolveTenant()
  const db = getMachineDb(tenantId)
  const messaging = featureAllowed(entitlements, FEATURES.MESSAGING) ? await getActiveMessagingChannel(db, tenantId) : null
  return { tenantId, db, email: user.primaryEmail.trim().toLowerCase(), messaging }
}

type Ctx = NonNullable<Awaited<ReturnType<typeof context>>>

async function channels(ctx: Ctx) {
  const { current, missing } = await getCustomerConsents(ctx.db, ctx.tenantId, ctx.email)
  const out: Array<{ channel: ConsentChannel; granted: boolean; at: string | null }> = [
    { channel: 'newsletter', granted: await isNewsletterActive(ctx.db, ctx.tenantId, ctx.email), at: current.newsletter?.at ?? null },
  ]
  if (ctx.messaging) out.push({ channel: ctx.messaging, granted: current[ctx.messaging]?.granted === true, at: current[ctx.messaging]?.at ?? null })
  return { channels: out, history: !missing }
}

export async function GET() {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  return NextResponse.json(await channels(ctx), { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(req: NextRequest) {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const b = ((await req.json().catch(() => null)) ?? {}) as { channel?: unknown; granted?: unknown }
  if (!isConsentChannel(b.channel) || typeof b.granted !== 'boolean') return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  const channel = b.channel
  try {
    if (channel === 'newsletter') {
      if (b.granted) {
        const { wasAlreadyActive } = await subscribeNewsletter(ctx.tenantId, ctx.email, ctx.db, 'cuenta')
        if (!wasAlreadyActive) await syncMarketingContact(ctx.db, ctx.tenantId, 'newsletter', { email: ctx.email })
      } else {
        const done = await unsubscribeNewsletter(ctx.db, ctx.tenantId, { email: ctx.email }, 'site', 'cuenta')
        if (done) await unsubscribeMarketingContact(ctx.db, ctx.tenantId, ctx.email)
        else await recordConsent(ctx.db, ctx.tenantId, { email: ctx.email, channel, granted: false, source: 'cuenta' })
      }
    } else {
      if (channel !== ctx.messaging) return NextResponse.json({ error: 'Canal no disponible' }, { status: 400 })
      const ok = await recordConsent(ctx.db, ctx.tenantId, { email: ctx.email, channel, granted: b.granted, source: 'cuenta' })
      if (!ok) return NextResponse.json({ error: 'No se pudo guardar tu preferencia' }, { status: 503 })
    }
    return NextResponse.json(await channels(ctx))
  } catch (e) {
    console.error('[account/communications]', (e as Error).message)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
