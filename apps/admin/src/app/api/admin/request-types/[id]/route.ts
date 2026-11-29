/** HU-322 · PATCH tipo de trámite (definición completa). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { saveRequestType, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const id = Number((await params).id)
  const b = await req.json().catch(() => ({}))
  const r = await saveRequestType(g.db, g.user.tenantId, { ...b, id })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 })
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'request_type.update', entity: 'request_type', entityId: id, summary: `Editó el trámite «${r.type.name}»` })
  return NextResponse.json({ type: r.type })
}
