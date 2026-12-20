/**
 * /api/admin/site-backups — HU-133 · respaldos del sitio y los datos.
 *   GET  → configuración (frecuencia y retención) + lista de respaldos.
 *   POST → crea un respaldo ahora.
 *   PUT  → guarda la configuración `{ schedule: 'off'|'daily'|'weekly', retention: 1..60 }`.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser, type AdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { listBackups, getBackupSettings, setBackupSettings, createBackup, logAudit } from '@merkiai/database'

export const maxDuration = 120

async function guard(): Promise<{ user: AdminUser } | { error: Response }> {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'configuracion')) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (!userCanManageData(user)) return { error: NextResponse.json({ error: 'Permisos insuficientes para esta operación de datos' }, { status: 403 }) }
  return { user }
}

export async function GET() {
  const g = await guard(); if ('error' in g) return g.error
  const db = getAdminDb(g.user.tenantId)
  const [settings, backups] = await Promise.all([getBackupSettings(db, g.user.tenantId), listBackups(db, g.user.tenantId)])
  return NextResponse.json({ settings, backups })
}

export async function POST() {
  const g = await guard(); if ('error' in g) return g.error
  const db = getAdminDb(g.user.tenantId)
  try {
    const backup = await createBackup(db, g.user.tenantId, { trigger: 'manual', createdBy: g.user.email })
    await logAudit(db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'site.backup', entity: 'site_backup', entityId: String(backup.id), summary: 'Respaldo manual del sitio y los datos' }).catch(() => undefined)
    return NextResponse.json({ backup }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear el respaldo' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  const g = await guard(); if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { schedule?: unknown; retention?: unknown }
  try {
    const settings = await setBackupSettings(getAdminDb(g.user.tenantId), g.user.tenantId, body)
    return NextResponse.json({ settings })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 500 })
  }
}
