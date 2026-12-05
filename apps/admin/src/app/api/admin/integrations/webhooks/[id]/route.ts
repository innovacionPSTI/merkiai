/**
 * HU-165 · Un webhook: PATCH { events?, active?, description?, action?: 'rotate' | 'ping' }, DELETE.
 * Rotar devuelve el nuevo secreto UNA vez.
 */
import { NextRequest, after } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { updateWebhookEndpoint, rotateWebhookSecret, enqueuePing, deleteWebhookEndpoint, deliverDueWebhooks, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  const body = (await req.json().catch(() => ({}))) as { events?: unknown; active?: unknown; description?: unknown; action?: unknown }
  try {
    if (body.action === 'rotate') {
      const secret = await rotateWebhookSecret(g.db, g.user.tenantId, id)
      await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'integrations.webhook_rotate', entity: 'webhook_endpoint', entityId: id, summary: 'Secreto de webhook rotado' })
      return NextResponse.json({ secret })
    }
    if (body.action === 'ping') {
      await enqueuePing(g.db, g.user.tenantId, id)
      after(() => deliverDueWebhooks(g.db, g.user.tenantId, 5).then(() => undefined, () => undefined))
      return NextResponse.json({ ok: true })
    }
    await updateWebhookEndpoint(g.db, g.user.tenantId, id, {
      events: Array.isArray(body.events) ? body.events.map(String) : undefined,
      active: typeof body.active === 'boolean' ? body.active : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
    })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'integrations.webhook_update', entity: 'webhook_endpoint', entityId: id, summary: 'Webhook actualizado', metadata: { active: body.active, events: body.events } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  await deleteWebhookEndpoint(g.db, g.user.tenantId, id)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'integrations.webhook_delete', entity: 'webhook_endpoint', entityId: id, summary: 'Webhook eliminado' })
  return NextResponse.json({ ok: true })
}
