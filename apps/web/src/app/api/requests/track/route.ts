/** GET /api/requests/track?n=&t= — HU-322 · estado de un trámite para el solicitante. */
import { NextRequest, NextResponse } from 'next/server'
import { getRequestForApplicant, checkRateLimit } from '@merkiai/database'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const { tenantId } = await resolveTenant()
  const db = getMachineDb(tenantId)
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const rl = await checkRateLimit(db, { tenantId, bucket: 'requests.track', ident: ip, windowSecs: 60, max: 30, lockSecs: 600 })
  if (!rl.allowed) return NextResponse.json({ error: 'Demasiadas consultas.' }, { status: 429 })
  const r = await getRequestForApplicant(db, (sp.get('n') ?? '').trim().toUpperCase(), (sp.get('t') ?? '').trim())
  if (!r) return NextResponse.json({ error: 'No encontramos una solicitud con esos datos.' }, { status: 404 })
  const { id: _id, ...pub } = r // el id interno no sale
  void _id
  return NextResponse.json(pub, { headers: { 'Cache-Control': 'no-store' } })
}
