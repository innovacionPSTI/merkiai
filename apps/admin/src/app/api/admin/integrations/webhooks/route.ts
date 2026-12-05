/**
 * HU-165 · Webhooks salientes de la tienda.
 *   GET  → { endpoints, deliveries, events }
 *   POST { url, events[], description? } → { endpoint, secret } (el secreto se muestra UNA vez)
 */
import { NextRequest, after } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listWebhookEndpoints, listWebhookDeliveries, createWebhookEndpoint, enqueuePing, deliverDueWebhooks, logAudit, WEBHOOK_EVENTS } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const [endpoints, deliveries] = await Promise.all([
    listWebhookEndpoints(g.db, g.user.tenantId).catch(() => []),
    listWebhookDeliveries(g.db, g.user.tenantId, { limit: 50 }).catch(() => []),
  ])
  return NextResponse.json({ endpoints, deliveries, events: WEBHOOK_EVENTS })
}

export async function POST(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { url?: unknown; events?: unknown; description?: unknown }
  try {
    const r = await createWebhookEndpoint(g.db, g.user.tenantId, {
      url: String(body.url ?? ''), events: Array.isArray(body.events) ? body.events.map(String) : [],
      description: typeof body.description === 'string' ? body.description : undefined,
    })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'integrations.webhook_create', entity: 'webhook_endpoint', entityId: r.endpoint.id, summary: `Webhook creado → ${new URL(r.endpoint.url).host}`, metadata: { events: r.endpoint.events } })
    // Prueba inmediata para que el integrador vea una entrega.
    await enqueuePing(g.db, g.user.tenantId, r.endpoint.id).catch(() => undefined)
    after(() => deliverDueWebhooks(g.db, g.user.tenantId, 5).then(() => undefined, () => undefined))
    return NextResponse.json(r, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
