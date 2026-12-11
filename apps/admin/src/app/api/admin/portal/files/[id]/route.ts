/** E23 · HU-343 · archivo privado: PATCH { access, groups } · DELETE (registro + objeto). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { updatePrivateFileAccess, deletePrivateFile, normalizeGroupIds, removePrivateObject, logAudit } from '@merkiai/database'
import { requirePortal } from '@/lib/portal-guard'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const { id } = await params
  const b = (await req.json().catch(() => ({}))) as { access?: unknown; groups?: unknown }
  const access = b.access === 'members' || b.access === 'groups' ? b.access : 'authenticated'
  const groups = normalizeGroupIds(b.groups)
  if (access === 'groups' && !groups.length) return NextResponse.json({ error: 'Elige al menos un grupo.' }, { status: 400 })
  try {
    await updatePrivateFileAccess(g.db, g.user.tenantId, id, access, groups)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'portal.private_file_access', entity: 'private_file', entityId: id, summary: `Acceso: ${access}` })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const { id } = await params
  try {
    const path = await deletePrivateFile(g.db, g.user.tenantId, id)
    if (!path) return NextResponse.json({ error: 'Archivo no encontrado' }, { status: 404 })
    await removePrivateObject(g.db, path)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'portal.private_file_delete', entity: 'private_file', entityId: id, summary: 'Archivo privado eliminado' })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo eliminar' }, { status: 400 })
  }
}
