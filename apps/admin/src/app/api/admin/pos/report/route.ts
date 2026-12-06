/** E25 · HU-487 · Reporte del POS: GET ?from=YYYY-MM-DD&to=YYYY-MM-DD&format=json|csv */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getPosReport, posReportToCsv } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(req: NextRequest) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const sp = req.nextUrl.searchParams
  const from = sp.get('from') ?? '', to = sp.get('to') ?? ''
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) return NextResponse.json({ error: 'Rango inválido' }, { status: 400 })
  if ((Date.parse(to) - Date.parse(from)) / 86400_000 > 370) return NextResponse.json({ error: 'El rango máximo es de un año.' }, { status: 400 })
  const report = await getPosReport(g.db, g.user.tenantId, { from, to })
  if (sp.get('format') === 'csv') {
    return new NextResponse(posReportToCsv(report), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="pos-${from}-${to}.csv"` } })
  }
  return NextResponse.json(report)
}
