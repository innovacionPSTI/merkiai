/** E25 · HU-424 · Mesas: GET ?locationId= · POST { locationId, label, seats } (requiere servicio en sala) */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listPosTables, createPosTable } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await requirePos()
  if ('error' in g) return g.error
  const loc = Number(req.nextUrl.searchParams.get('locationId')) || undefined
  return NextResponse.json({ tables: (await listPosTables(g.db, g.user.tenantId, loc)).filter((x) => x.active) })
}

export async function POST(req: NextRequest) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  if (!g.dineIn) return NextResponse.json({ error: 'Tu plan no incluye el servicio en sala.' }, { status: 403 })
  const b = (await req.json().catch(() => ({}))) as { locationId?: unknown; label?: unknown; seats?: unknown }
  try {
    await createPosTable(g.db, g.user.tenantId, { locationId: Number(b.locationId), label: String(b.label ?? ''), seats: Number(b.seats) || 4 })
    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo crear' }, { status: 400 })
  }
}
