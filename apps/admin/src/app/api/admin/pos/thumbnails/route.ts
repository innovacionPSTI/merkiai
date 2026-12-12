/** E25 · HU-497 · GET → imágenes del catálogo sin miniatura para la caja (máx. 500 por vuelta). */
import { NextResponse } from '@/lib/api-response'
import { catalogImageUrls, missingThumbnails } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const urls = await catalogImageUrls(g.db, g.user.tenantId)
  const missing = await missingThumbnails(urls.slice(0, 500))
  return NextResponse.json({ total: urls.length, missing })
}
