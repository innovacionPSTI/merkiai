/** E25 · HU-426 · Tablero del POS: GET ?days=1|7|30 → ventas por caja/cajero/sede, cajas abiertas y alertas */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getPosDashboard } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const days = [1, 7, 30].includes(Number(req.nextUrl.searchParams.get('days'))) ? Number(req.nextUrl.searchParams.get('days')) : 1
  const since = new Date(Date.now() - days * 86400_000).toISOString()
  return NextResponse.json(await getPosDashboard(g.db, g.user.tenantId, { since }))
}
