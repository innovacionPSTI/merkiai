/**
 * /api/admin/vip-campaigns/suggest-segments — HU-295 · audiencia sugerida para una campaña.
 *   POST { product_ids, category_ids }                       → sugerencias (tamaño, puntaje, motivo; sin listar clientes)
 *   PUT  { key, name, product_ids, category_ids }            → crea el segmento de una propuesta CONFIRMADA
 * Nunca envía comunicaciones: solo propone y, si el comerciante confirma, crea el segmento.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { suggestSegmentsForCampaign, createSuggestedSegment, logAudit } from '@merkiai/database'
import { vipGuard } from '../_guard'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const ids = (v: unknown) => (Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500) : [])

export async function POST(req: NextRequest) {
  const g = await vipGuard()
  if ('error' in g) return g.error
  const b = ((await req.json().catch(() => null)) ?? {}) as { product_ids?: unknown; category_ids?: unknown }
  const suggestions = await suggestSegmentsForCampaign(g.db, g.adminUser.tenantId, { productIds: ids(b.product_ids), categoryIds: ids(b.category_ids) })
  return NextResponse.json({ suggestions })
}

export async function PUT(req: NextRequest) {
  const g = await vipGuard()
  if ('error' in g) return g.error
  const b = ((await req.json().catch(() => null)) ?? {}) as { key?: unknown; name?: unknown; product_ids?: unknown; category_ids?: unknown }
  const key = typeof b.key === 'string' ? b.key : ''
  const name = typeof b.name === 'string' ? b.name : ''
  if (!/^(rules:[a-z-]+|affinity:scope)$/.test(key)) return NextResponse.json({ error: 'Propuesta inválida.' }, { status: 400 })
  try {
    const r = await createSuggestedSegment(g.db, g.adminUser.tenantId, { key, name, scope: { productIds: ids(b.product_ids), categoryIds: ids(b.category_ids) } })
    await logAudit(g.db, { tenantId: g.adminUser.tenantId, actorEmail: g.adminUser.email, actorRole: g.adminUser.role, action: 'segment.create_suggested', entity: 'customer_segment', entityId: r.id, summary: `Segmento sugerido «${name}» (${r.size} clientes)`, metadata: { key } }).catch(() => undefined)
    return NextResponse.json({ segment: { id: r.id, name: name.trim().slice(0, 80), size: r.size } }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear el segmento.' }, { status: 400 })
  }
}
