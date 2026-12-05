/** HU-165 · Revocar una llave de API (DELETE). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { revokeApiKey, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  await revokeApiKey(g.db, g.user.tenantId, id)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'integrations.api_key_revoke', entity: 'api_key', entityId: id, summary: 'Llave de API revocada' })
  return NextResponse.json({ ok: true })
}
