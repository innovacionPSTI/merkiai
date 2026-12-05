/**
 * HU-165 · Llaves de la API pública.
 *   GET → { keys, scopes } · POST { name, scopes[] } → { key, record } (la llave se muestra UNA vez)
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listApiKeys, createApiKey, logAudit, API_SCOPES } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  return NextResponse.json({ keys: await listApiKeys(g.db, g.user.tenantId).catch(() => []), scopes: API_SCOPES })
}

export async function POST(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { name?: unknown; scopes?: unknown }
  try {
    const r = await createApiKey(g.db, g.user.tenantId, { name: String(body.name ?? ''), scopes: Array.isArray(body.scopes) ? body.scopes.map(String) : [], createdBy: g.user.email })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'integrations.api_key_create', entity: 'api_key', entityId: r.record.id, summary: `Llave de API creada: ${r.record.name}`, metadata: { scopes: r.record.scopes, prefix: r.record.prefix } })
    return NextResponse.json(r, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
