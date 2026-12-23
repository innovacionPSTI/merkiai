/**
 * GET /api/certificates/pdf?n=&t= — HU-323 · el titular descarga su certificado
 * con el número y el código de seguimiento de su trámite (el PDF trae su
 * documento completo, por eso no es público por código de verificación).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getRequestForApplicant, getCertificate, certificatePdf, getStoreConfig, checkRateLimit } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { canonicalSiteUrl } from '@/lib/base-url'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const { tenantId } = await resolveTenant()
  const db = getMachineDb(tenantId)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const rl = await checkRateLimit(db, { tenantId, bucket: 'certificates.pdf', ident: ip, windowSecs: 60, max: 20, lockSecs: 600 })
  if (!rl.allowed) return NextResponse.json({ error: 'Demasiadas consultas.' }, { status: 429 })
  const r = await getRequestForApplicant(db, (sp.get('n') ?? '').toUpperCase(), sp.get('t') ?? '')
  if (!r?.certificateCode) return NextResponse.json({ error: 'No hay certificado para esta solicitud.' }, { status: 404 })
  const cert = await getCertificate(db, { code: r.certificateCode })
  if (!cert || cert.revokedAt) return NextResponse.json({ error: 'Certificado no disponible.' }, { status: 404 })
  const cfg = await getStoreConfig(db, tenantId).catch(() => null)
  const pdf = certificatePdf(cert, cfg?.store_name ?? 'Merkiai', (await canonicalSiteUrl(req)))
  return new Response(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="certificado-${cert.code}.pdf"`, 'Cache-Control': 'no-store' },
  })
}
