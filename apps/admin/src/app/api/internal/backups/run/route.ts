/**
 * POST /api/internal/backups/run — HU-133 · respaldos programados.
 *
 * Lo dispara a diario la consola junto con la retención (server-to-server). Crea
 * el respaldo de cada tienda con frecuencia diaria/semanal vencida (BD compartida)
 * y de los tenants dedicados que envía la consola, y aplica su retención.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createServerClient, listTenantsDueForBackup, getBackupSettings, isBackupDue, listBackups, createBackup, safeLog } from '@merkiai/database'
import { withInternalAuth } from '@/lib/internal-route'
import { getAdminDb } from '@/lib/admin-db'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export const POST = withInternalAuth(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as { dedicatedTenantIds?: unknown }
  const dedicated = Array.isArray(body.dedicatedTenantIds)
    ? body.dedicatedTenantIds.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))
    : []
  const due: Array<{ tenantId: string; retention: number }> = await listTenantsDueForBackup(createServerClient()).catch(() => [])
  for (const tenantId of dedicated) {
    const db = getAdminDb(tenantId, 'respaldos-cron')
    const s = await getBackupSettings(db, tenantId).catch(() => null)
    if (!s || s.schedule === 'off') continue
    const last = (await listBackups(db, tenantId).catch(() => []))[0]?.created_at ?? null
    if (isBackupDue(s.schedule, last, new Date()) && !due.some((d) => d.tenantId === tenantId)) due.push({ tenantId, retention: s.retention })
  }
  const out = { tenants: due.length, created: 0, errors: 0 }
  for (const d of due) {
    try {
      await createBackup(getAdminDb(d.tenantId, 'respaldos-cron'), d.tenantId, { trigger: 'scheduled', createdBy: 'sistema', retention: d.retention })
      out.created++
    } catch (e) {
      out.errors++
      safeLog('error', 'backups.run', `tenant ${d.tenantId}`, { error: e instanceof Error ? e.message : String(e) })
    }
  }
  return NextResponse.json(out)
})
