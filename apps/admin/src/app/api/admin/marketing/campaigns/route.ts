/**
 * E22 · HU-331 · Reporte de campañas: GET ?dias=30[&format=csv]
 * Gated por la sección "pedidos" + entitlement `marketing`.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getCampaignReport, campaignsToCsv } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function GET(req: NextRequest) {
  const g = await verticalAccess('pedidos', FEATURES.MARKETING)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const sp = new URL(req.url).searchParams
  const days = Math.min(365, Math.max(1, Number(sp.get('dias')) || 30))
  const r = await getCampaignReport(g.db, days)
  if (sp.get('format') === 'csv') {
    return new Response(campaignsToCsv(r.rows), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="campanas-${days}d.csv"` },
    })
  }
  return NextResponse.json(r)
}
