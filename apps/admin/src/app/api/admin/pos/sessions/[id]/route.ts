/** E25 · HU-488 · Detalle de un arqueo: ventas con sus medios, movimientos y abonos. */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getCashSessionDetail } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Arqueo inválido' }, { status: 400 })
  const detail = await getCashSessionDetail(g.db, g.user.tenantId, id)
  return detail ? NextResponse.json(detail) : NextResponse.json({ error: 'No encontrado' }, { status: 404 })
}
