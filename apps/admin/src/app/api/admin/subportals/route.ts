/** E23 · HU-341 · sub-portales: GET lista (con editores) · POST { label, slug?, publishMode? } (límite `max_subportales`). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listSubportals, listSubportalEditors, createSubportal, logAudit } from '@merkiai/database'
import { resolveLimit, LIMITS } from '@/lib/entitlements'
import { requireSubportals } from '@/lib/subportals-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireSubportals()
  if ('error' in g) return g.error
  const list = await listSubportals(g.db)
  const editors = await Promise.all(list.map((s) => listSubportalEditors(g.db, g.user.tenantId, s.key).catch(() => [])))
  return NextResponse.json({ subportals: list.map((s, i) => ({ ...s, editors: editors[i] })), limit: g.entitlements ? resolveLimit(g.entitlements, LIMITS.MAX_SUBPORTALS) : null })
}

export async function POST(req: NextRequest) {
  const g = await requireSubportals(true)
  if ('error' in g) return g.error
  const b = (await req.json().catch(() => ({}))) as { label?: unknown; slug?: unknown; publishMode?: unknown }
  const max = g.entitlements ? resolveLimit(g.entitlements, LIMITS.MAX_SUBPORTALS) : null
  if (max != null && (await listSubportals(g.db)).length >= max) return NextResponse.json({ error: `Tu plan permite ${max} sub-portal(es).`, code: 'limit', key: LIMITS.MAX_SUBPORTALS }, { status: 403 })
  try {
    const sp = await createSubportal(g.db, g.user.tenantId, { label: typeof b.label === 'string' ? b.label : '', slug: typeof b.slug === 'string' ? b.slug : undefined, publishMode: b.publishMode === 'approval' ? 'approval' : 'direct' })
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'subportal.create', entity: 'subportal', entityId: sp.key, summary: `Sub-portal «${sp.label}» (/${sp.slug})` })
    return NextResponse.json({ subportal: sp }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
