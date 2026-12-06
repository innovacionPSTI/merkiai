/** E25 · HU-420 · Sesiones de caja (arqueos): GET */
import { NextResponse } from '@/lib/api-response'
import { listCashSessions } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePos()
  if ('error' in g) return g.error
  return NextResponse.json({ sessions: await listCashSessions(g.db, g.user.tenantId, 100) })
}
