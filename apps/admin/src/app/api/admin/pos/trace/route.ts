/**
 * E25 · HU-511 · Trazabilidad.
 *   GET ?code=SERIAL|LOTE   → en qué pedidos salió y su estado en inventario
 *   GET ?expiring=DÍAS      → lotes vencidos o que vencen en los próximos días
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { findTrace, listExpiringLots } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'
const MISSING = 'Aplica la migración e17/124_pos_traceability para usar seriales y lotes.'
const missing = (e: unknown) => /stock_lots|stock_serials|order_item_traces|tracking/.test(String((e as Error)?.message ?? ''))

export async function GET(req: NextRequest) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const sp = req.nextUrl.searchParams
  try {
    if (sp.has('expiring')) {
      const days = Math.min(365, Math.max(0, Math.round(Number(sp.get('expiring')) || 30)))
      const until = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
      return NextResponse.json({ lots: await listExpiringLots(g.db, g.user.tenantId, until) })
    }
    const code = (sp.get('code') ?? '').trim()
    if (code.length < 2 || code.length > 80) return NextResponse.json({ error: 'Escribe el serial o el lote.' }, { status: 400 })
    return NextResponse.json({ hits: await findTrace(g.db, g.user.tenantId, code) })
  } catch (e) {
    return NextResponse.json({ error: missing(e) ? MISSING : 'No se pudo consultar la trazabilidad.' }, { status: missing(e) ? 409 : 500 })
  }
}
