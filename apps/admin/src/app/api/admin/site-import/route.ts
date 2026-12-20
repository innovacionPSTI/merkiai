/**
 * POST /api/admin/site-import — HU-123 v2 / HU-133 · restaura un respaldo de sitio.
 *
 * Body JSON: `{ package?: <respaldo .json>, backupId?: number, strategy?: 'skip'|'update',
 * theme?: boolean, storeConfig?: boolean, dryRun?: boolean }`.
 * `dryRun` devuelve solo el plan (qué se crea, actualiza u omite) para previsualizar.
 * Solo roles con permiso de configuración y de datos en volumen (HU-134); auditado.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { importSite, readBackupFile, logAudit, SitePackageError } from '@merkiai/database'

export const maxDuration = 120
const MAX_BYTES = 15 * 1024 * 1024

export async function POST(req: NextRequest) {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'configuracion')) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanManageData(user)) return NextResponse.json({ error: 'Permisos insuficientes para esta operación de datos' }, { status: 403 })
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return NextResponse.json({ error: 'El respaldo supera 15 MB' }, { status: 413 })

  const body = (await req.json().catch(() => null)) as { package?: unknown; backupId?: unknown; strategy?: unknown; theme?: unknown; storeConfig?: unknown; dryRun?: unknown } | null
  if (!body) return NextResponse.json({ error: 'Cuerpo inválido' }, { status: 400 })
  const db = getAdminDb(user.tenantId)
  try {
    const raw = body.backupId != null ? await readBackupFile(db, user.tenantId, Number(body.backupId)) : body.package
    const opts = {
      strategy: body.strategy === 'update' ? 'update' as const : 'skip' as const,
      theme: body.theme === true,
      storeConfig: body.storeConfig === true,
      dryRun: body.dryRun === true,
    }
    const result = await importSite(db, user.tenantId, raw, opts)
    if (!opts.dryRun) {
      await logAudit(db, {
        tenantId: user.tenantId, actorEmail: user.email, actorRole: user.role, action: 'site.restore', entity: 'site', entityId: body.backupId != null ? String(body.backupId) : 'archivo',
        summary: `Restauración del sitio (${result.applied} piezas aplicadas${result.errors.length ? `, ${result.errors.length} con error` : ''})`,
        metadata: { strategy: opts.strategy, theme: opts.theme, storeConfig: opts.storeConfig, errors: result.errors.slice(0, 20) },
      }).catch(() => undefined)
    }
    return NextResponse.json(result)
  } catch (e) {
    const known = e instanceof SitePackageError || (e instanceof Error && /Respaldo no encontrado|No se pudo leer/.test(e.message))
    return NextResponse.json({ error: known ? (e as Error).message : 'No se pudo restaurar el respaldo' }, { status: known ? 400 : 500 })
  }
}
