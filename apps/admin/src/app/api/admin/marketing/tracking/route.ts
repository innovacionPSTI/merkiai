/**
 * E22 · HU-330 · IDs de píxeles de la tienda (GA4, Meta, Clarity, LinkedIn).
 *   GET   → { tracking }
 *   PATCH { ga4_id?, meta_pixel_id?, clarity_id?, linkedin_partner_id? } → valida formato y guarda
 * Solo admin/super_admin (cambia scripts que se cargan en la tienda).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { getTracking, saveTracking, logAudit } from '@merkiai/database'

async function guard() {
  const u = await getAdminUser()
  if (!u || (u.role !== 'super_admin' && u.role !== 'admin')) return null
  return { user: u, db: getAdminDb(u.tenantId) }
}

export async function GET() {
  const g = await guard()
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  return NextResponse.json({ tracking: await getTracking(g.db, g.user.tenantId) })
}

export async function PATCH(req: NextRequest) {
  const g = await guard()
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const r = await saveTracking(g.db, g.user.tenantId, body)
  if ('error' in r) return NextResponse.json({ error: r.error }, { status: 422 })
  await logAudit(g.db, {
    tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'config.update', entity: 'store_config',
    summary: `Actualizó los píxeles de marketing (${Object.keys(r.value).join(', ') || 'ninguno'})`,
  }).catch(() => undefined)
  return NextResponse.json({ tracking: r.value })
}
