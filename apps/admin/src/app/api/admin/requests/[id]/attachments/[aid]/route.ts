/** HU-322 · Descarga de un adjunto (privado; solo panel con acceso a Trámites). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getRequestAttachment } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; aid: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const { id, aid } = await params
  const file = await getRequestAttachment(g.db, Number(id), Number(aid))
  if (!file) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
  const safeName = file.fileName.replace(/[^\w.\- ]/g, '_')
  return new Response(new Uint8Array(file.content), {
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  })
}
