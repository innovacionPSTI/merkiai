/**
 * E23 · HU-341 · un sub-portal:
 *   PATCH { label?, publishMode?, style?, enabled?, editors? (texto o lista de correos) }
 *   DELETE → sus páginas pasan al portal raíz en borrador; su menú se borra.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { updateSubportal, deleteSubportal, setSubportalEditors, parseEmailList, logAudit } from '@merkiai/database'
import { requireSubportals } from '@/lib/subportals-guard'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const g = await requireSubportals(true)
  if ('error' in g) return g.error
  const { key } = await params
  const b = (await req.json().catch(() => ({}))) as { label?: unknown; publishMode?: unknown; style?: unknown; enabled?: unknown; editors?: unknown }
  try {
    await updateSubportal(g.db, g.user.tenantId, key, {
      ...(typeof b.label === 'string' ? { label: b.label } : {}),
      ...(b.publishMode === 'direct' || b.publishMode === 'approval' ? { publishMode: b.publishMode } : {}),
      ...(b.style !== undefined ? { style: b.style } : {}),
      ...(typeof b.enabled === 'boolean' ? { enabled: b.enabled } : {}),
    })
    let editors: number | undefined
    if (b.editors !== undefined) editors = await setSubportalEditors(g.db, g.user.tenantId, key, parseEmailList(Array.isArray(b.editors) ? b.editors.join('\n') : String(b.editors ?? '')).emails)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'subportal.update', entity: 'subportal', entityId: key, summary: editors !== undefined ? `Sub-portal actualizado · ${editors} editor(es)` : 'Sub-portal actualizado' })
    return NextResponse.json({ ok: true, editors })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const g = await requireSubportals(true)
  if ('error' in g) return g.error
  const { key } = await params
  try {
    await deleteSubportal(g.db, g.user.tenantId, key)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'subportal.delete', entity: 'subportal', entityId: key, summary: 'Sub-portal eliminado' })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo eliminar' }, { status: 400 })
  }
}
