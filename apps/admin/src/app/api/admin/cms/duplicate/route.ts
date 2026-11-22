/**
 * POST /api/admin/cms/duplicate — HU-251
 * Duplica una sección (con sus ítems) o un ítem. La copia se añade al final
 * (mayor order_index + 1); `section_key`/ids se regeneran (default de BD).
 * Body: { resource: 'sections'|'items', id }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { recordPageRevision } from '@/lib/page-revisions'
import { userCanAccess } from '@/lib/roles'
import { duplicateCmsNode } from '@merkiai/database'

export async function POST(req: NextRequest) {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'contenido')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const body = await req.json().catch(() => ({}))
  const resource = body.resource as 'sections' | 'items'
  const id = Number(body.id)
  if ((resource !== 'sections' && resource !== 'items') || !Number.isFinite(id)) {
    return NextResponse.json({ error: 'parámetros inválidos' }, { status: 400 })
  }
  const db = getAdminDb(user.tenantId)
  try {
    const r = await duplicateCmsNode(db, user.tenantId, resource, id)
    if (r.ok) {
      await recordPageRevision(db, user, resource === 'sections' ? { sectionId: r.id } : { itemId: r.id })
      return NextResponse.json({ id: r.id }, { status: 201 })
    }
    if ('notFound' in r) return NextResponse.json({ error: resource === 'sections' ? 'Sección no encontrada' : 'Ítem no encontrado' }, { status: 404 })
    return NextResponse.json({ error: r.error }, { status: 500 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 500 })
  }
}
