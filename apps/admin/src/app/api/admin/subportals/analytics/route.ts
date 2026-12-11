/** E23 · HU-341 · visitas por sub-portal (agregadas, sin datos personales): GET ?days=30 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getPageViewReport } from '@merkiai/database'
import { requireSubportals } from '@/lib/subportals-guard'
import { scopeOf } from '@/lib/subportal-scope'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await requireSubportals()
  if ('error' in g) return g.error
  const days = Math.min(365, Math.max(1, Number(new URL(req.url).searchParams.get('days')) || 30))
  const report = await getPageViewReport(g.db, g.user.tenantId, days)
  const scope = await scopeOf(g.db, g.user)
  return NextResponse.json({ days, report: scope ? report.filter((r) => scope.includes(r.key)) : report })
}
