/**
 * /api/admin/site-backups/[id] — HU-133
 *   GET    → descarga (redirige a una URL firmada de 60 s del bucket privado).
 *   DELETE → borra el archivo y el registro.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { signBackupUrl, deleteBackup, logAudit } from '@merkiai/database'

async function ctx(params: Promise<{ id: string }>) {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'configuracion') || !userCanManageData(user)) return null
  const id = Number((await params).id)
  return Number.isInteger(id) && id > 0 ? { user, id, db: getAdminDb(user.tenantId) } : null
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const c = await ctx(params)
  if (!c) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const url = await signBackupUrl(c.db, c.user.tenantId, c.id)
  if (!url) return NextResponse.json({ error: 'Respaldo no encontrado' }, { status: 404 })
  return NextResponse.redirect(url, 302)
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const c = await ctx(params)
  if (!c) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const ok = await deleteBackup(c.db, c.user.tenantId, c.id)
  if (!ok) return NextResponse.json({ error: 'Respaldo no encontrado' }, { status: 404 })
  await logAudit(c.db, { tenantId: c.user.tenantId, actorEmail: c.user.email, actorRole: c.user.role, action: 'site.backup_delete', entity: 'site_backup', entityId: String(c.id), summary: 'Respaldo eliminado' }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
