/** E23 · HU-341 · aprobación de publicación: GET pendientes · POST { pageKey, approve } (solo administradores). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPendingReviews, resolvePageReview, logAudit } from '@merkiai/database'
import { requireSubportals } from '@/lib/subportals-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireSubportals()
  if ('error' in g) return g.error
  return NextResponse.json({ reviews: await listPendingReviews(g.db, g.user.tenantId) })
}

export async function POST(req: NextRequest) {
  const g = await requireSubportals(true)
  if ('error' in g) return g.error
  const b = (await req.json().catch(() => ({}))) as { pageKey?: unknown; approve?: unknown }
  if (typeof b.pageKey !== 'string' || !b.pageKey) return NextResponse.json({ error: 'Página inválida' }, { status: 400 })
  try {
    await resolvePageReview(g.db, g.user.tenantId, b.pageKey, b.approve === true)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: b.approve === true ? 'subportal.page_approved' : 'subportal.page_rejected', entity: 'page', entityId: b.pageKey, summary: b.approve === true ? 'Publicación aprobada' : 'Publicación rechazada' })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo resolver' }, { status: 400 })
  }
}
