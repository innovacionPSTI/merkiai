/** HU-166 · Reintentar un documento con error o rechazado (tras corregir datos): POST */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { retryFiscalDocument, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Documento inválido' }, { status: 400 })
  await retryFiscalDocument(g.db, g.user.tenantId, id)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'einvoicing.retry', entity: 'fiscal_document', entityId: id, summary: 'Reintento de documento fiscal' })
  return NextResponse.json({ ok: true })
}
