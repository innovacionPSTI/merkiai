/**
 * E23 · HU-343 · un grupo de la intranet:
 *   GET → { members: string[] } · PUT { emails } reemplaza los miembros
 *   PATCH { name } · DELETE
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPortalGroupMembers, setPortalGroupMembers, renamePortalGroup, deletePortalGroup, parseEmailList, logAudit } from '@merkiai/database'
import { requirePortal } from '@/lib/portal-guard'

export const dynamic = 'force-dynamic'
const idOf = async (p: Promise<{ id: string }>) => { const n = Number((await p).id); return Number.isInteger(n) && n > 0 ? n : null }

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePortal()
  if ('error' in g) return g.error
  const id = await idOf(params)
  if (!id) return NextResponse.json({ error: 'Grupo inválido' }, { status: 400 })
  return NextResponse.json({ members: await listPortalGroupMembers(g.db, g.user.tenantId, id) })
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const id = await idOf(params)
  const b = (await req.json().catch(() => ({}))) as { emails?: unknown }
  if (!id) return NextResponse.json({ error: 'Grupo inválido' }, { status: 400 })
  const parsed = parseEmailList(typeof b.emails === 'string' ? b.emails : Array.isArray(b.emails) ? b.emails.join('\n') : '')
  try {
    const n = await setPortalGroupMembers(g.db, g.user.tenantId, id, parsed.emails)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'portal.group_members', entity: 'portal_group', entityId: id, summary: `Miembros del grupo actualizados (${n})` })
    return NextResponse.json({ saved: n, invalid: parsed.invalid.slice(0, 50) })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const id = await idOf(params)
  const b = (await req.json().catch(() => ({}))) as { name?: unknown }
  if (!id) return NextResponse.json({ error: 'Grupo inválido' }, { status: 400 })
  try {
    await renamePortalGroup(g.db, g.user.tenantId, id, typeof b.name === 'string' ? b.name : '')
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePortal(true)
  if ('error' in g) return g.error
  const id = await idOf(params)
  if (!id) return NextResponse.json({ error: 'Grupo inválido' }, { status: 400 })
  try {
    await deletePortalGroup(g.db, g.user.tenantId, id)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'portal.group_delete', entity: 'portal_group', entityId: id, summary: 'Grupo eliminado' })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo eliminar' }, { status: 400 })
  }
}
