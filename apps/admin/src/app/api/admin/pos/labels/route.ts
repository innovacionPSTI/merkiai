/** E25 · HU-509 · GET ?q= → variantes para imprimir etiquetas con código de barras. */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listLabelVariants } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await requirePos(false)
  if ('error' in g) return g.error
  const q = req.nextUrl.searchParams.get('q')?.slice(0, 60) ?? ''
  return NextResponse.json({ variants: await listLabelVariants(g.db, g.user.tenantId, q) })
}
