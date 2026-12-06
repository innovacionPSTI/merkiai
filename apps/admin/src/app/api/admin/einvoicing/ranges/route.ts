/** HU-166 · Alta de una resolución de numeración: POST { docType, prefix, resolutionNumber, rangeFrom, rangeTo, validFrom, validTo, technicalKey? } */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { normalizeRangeInput, createNumberingRange, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const v = normalizeRangeInput((await req.json().catch(() => ({}))) as Record<string, unknown>)
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
  try {
    const range = await createNumberingRange(g.db, g.user.tenantId, v.value)
    await logAudit(g.db, {
      tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'einvoicing.range_create', entity: 'fiscal_numbering_range', entityId: range.id,
      summary: `Numeración ${range.prefix}${range.rangeFrom}–${range.prefix}${range.rangeTo}`, metadata: { docType: range.docType, resolution: range.resolutionNumber },
    })
    return NextResponse.json({ range }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}
