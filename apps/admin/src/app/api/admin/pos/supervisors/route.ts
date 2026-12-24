/**
 * E25 · HU-524 · Supervisores de sede del panel: un usuario del panel (por correo)
 * que puede fijar metas y corregir el asesor de las ventas solo de sus sedes.
 *   GET                                  → lista
 *   PUT    { email, locationIds[] }      → crea o actualiza (solo Admin)
 *   DELETE ?id=                          → quita (solo Admin)
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPanelSupervisors, savePanelSupervisor, deletePanelSupervisor, logAudit } from '@merkiai/database'
import { validatePanelSupervisor } from '@merkiai/database/pos'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  return NextResponse.json({ rows: await listPanelSupervisors(g.db, g.user.tenantId) })
}

export async function PUT(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const v = validatePanelSupervisor(((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>)
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
  if (v.value.email === g.user.email.trim().toLowerCase()) return NextResponse.json({ error: 'Ya administras todas las sedes.' }, { status: 400 })
  try {
    await savePanelSupervisor(g.db, g.user.tenantId, v.value)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.supervisor_save', entity: 'pos_panel_supervisor', entityId: v.value.email, summary: `Supervisor de sede: ${v.value.email}`, metadata: { locationIds: v.value.locationIds } }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const id = Number(req.nextUrl.searchParams.get('id'))
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Supervisor inválido' }, { status: 400 })
  try {
    await deletePanelSupervisor(g.db, g.user.tenantId, id)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'pos.supervisor_delete', entity: 'pos_panel_supervisor', entityId: id, summary: 'Supervisor de sede quitado' }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
