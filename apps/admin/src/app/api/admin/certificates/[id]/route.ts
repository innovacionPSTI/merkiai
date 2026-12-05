/** HU-323 · PATCH { reason } → revoca el certificado (queda la constancia, auditado). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { revokeCertificate, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.CERTIFICATES)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const id = Number((await params).id)
  const b = await req.json().catch(() => ({}))
  const reason = String(b.reason ?? '').trim()
  if (!reason) return NextResponse.json({ error: 'Indica el motivo de la revocación.' }, { status: 400 })
  if (!(await revokeCertificate(g.db, id, reason))) return NextResponse.json({ error: 'No encontrado o ya revocado' }, { status: 404 })
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'certificate.revoke', entity: 'certificate', entityId: id, summary: 'Revocó un certificado', metadata: { reason } })
  return NextResponse.json({ ok: true })
}
