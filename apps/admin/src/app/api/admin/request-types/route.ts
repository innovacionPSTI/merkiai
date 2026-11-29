/**
 * HU-322 · Tipos de trámite.
 *   GET                       → tipos + plantillas disponibles
 *   POST { template } | {...} → crea desde plantilla o definición
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listRequestTypes, saveRequestType, REQUEST_TEMPLATES, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function GET() {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { types, supported } = await listRequestTypes(g.db)
  return NextResponse.json({ types, supported, templates: REQUEST_TEMPLATES.map((t) => ({ key: t.key, name: t.name, description: t.description })) })
}

export async function POST(req: NextRequest) {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const base = typeof b.template === 'string' ? REQUEST_TEMPLATES.find((t) => t.key === b.template) : b
  if (!base) return NextResponse.json({ error: 'Plantilla no encontrada' }, { status: 404 })
  const r = await saveRequestType(g.db, g.user.tenantId, { ...base, id: undefined })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 422 })
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'request_type.create', entity: 'request_type', entityId: r.type.id, summary: `Creó el trámite «${r.type.name}»` })
  return NextResponse.json({ type: r.type }, { status: 201 })
}
