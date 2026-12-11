/** E23 · HU-343 · grupos de la intranet: GET lista (con nº de miembros) · POST { name } */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPortalGroups, createPortalGroup, logAudit } from '@merkiai/database'
import { requirePortal } from '@/lib/portal-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePortal()
  if ('error' in g) return g.error
  return NextResponse.json({ groups: await listPortalGroups(g.db, g.user.tenantId).catch(() => []) })
}

export async function POST(req: NextRequest) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const b = (await req.json().catch(() => ({}))) as { name?: unknown }
  try {
    const group = await createPortalGroup(g.db, g.user.tenantId, typeof b.name === 'string' ? b.name : '')
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'portal.group_create', entity: 'portal_group', entityId: group.id, summary: `Grupo «${group.name}» creado` })
    return NextResponse.json({ group }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
