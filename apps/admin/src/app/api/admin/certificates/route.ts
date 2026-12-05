/** HU-323 · POST emisión manual de un certificado (p. ej. al completar un programa). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { issueCertificate, logAudit } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function POST(req: NextRequest) {
  const g = await verticalAccess('clientes', FEATURES.CERTIFICATES)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const holderName = String(b.holderName ?? '').trim(), title = String(b.title ?? '').trim()
  if (!holderName || !title) return NextResponse.json({ error: 'Titular y título son obligatorios.' }, { status: 400 })
  const cert = await issueCertificate(g.db, g.user.tenantId, {
    holderName, title, holderDocument: String(b.holderDocument ?? '').trim() || null, body: String(b.body ?? '').trim() || null,
    signerName: String(b.signerName ?? '').trim() || null, signerRole: String(b.signerRole ?? '').trim() || null,
  }, g.user.email)
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'certificate.issue', entity: 'certificate', entityId: cert.code, summary: `Emitió el certificado ${cert.code}` })
  return NextResponse.json({ certificate: cert }, { status: 201 })
}
