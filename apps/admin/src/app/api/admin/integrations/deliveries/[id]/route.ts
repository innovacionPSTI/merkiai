/** HU-165 · Reenviar una entrega (POST). */
import { NextRequest, after } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { redeliverWebhook, deliverDueWebhooks } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  await redeliverWebhook(g.db, g.user.tenantId, Number((await params).id))
  after(() => deliverDueWebhooks(g.db, g.user.tenantId, 5).then(() => undefined, () => undefined))
  return NextResponse.json({ ok: true })
}
