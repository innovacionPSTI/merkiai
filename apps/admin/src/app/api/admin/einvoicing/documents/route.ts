/** HU-166 · Documentos fiscales: GET ?status= → { documents } · POST { orderId } encola un pedido pagado */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listFiscalDocuments, enqueueFiscalDocument, logAudit, type FiscalDocStatus } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'
const STATUSES: FiscalDocStatus[] = ['pending', 'issued', 'rejected', 'error', 'voided']

export async function GET(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const s = req.nextUrl.searchParams.get('status') as FiscalDocStatus | null
  return NextResponse.json({ documents: await listFiscalDocuments(g.db, g.user.tenantId, { status: s && STATUSES.includes(s) ? s : undefined, limit: 100 }) })
}

export async function POST(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const body = (await req.json().catch(() => ({}))) as { orderId?: unknown }
  const orderId = Number(body.orderId)
  if (!Number.isInteger(orderId) || orderId <= 0) return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })
  try { await enqueueFiscalDocument(g.db, g.user.tenantId, orderId) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo encolar' }, { status: 400 }) }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'einvoicing.enqueue', entity: 'order', entityId: orderId, summary: 'Factura encolada manualmente' })
  return NextResponse.json({ ok: true }, { status: 201 })
}
