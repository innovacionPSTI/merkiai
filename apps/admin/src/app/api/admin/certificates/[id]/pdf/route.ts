/** HU-323 · Descarga del PDF de un certificado desde el panel. */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getCertificate, certificatePdf, getStoreConfig } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import { resolveStoreBaseUrl } from '@/lib/store-url'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.CERTIFICATES)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const cert = await getCertificate(g.db, { id: Number((await params).id) })
  if (!cert) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
  const cfg = await getStoreConfig(g.db, g.user.tenantId).catch(() => null)
  const base = (await resolveStoreBaseUrl(g.user.tenantId)) ?? ''
  return new Response(new Uint8Array(certificatePdf(cert, cfg?.store_name ?? 'Merkiai', base)), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="certificado-${cert.code}.pdf"`, 'Cache-Control': 'no-store' },
  })
}
