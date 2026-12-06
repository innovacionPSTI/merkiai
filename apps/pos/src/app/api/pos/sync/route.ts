/**
 * POST /api/pos/sync — HU-421 · aplica un lote de eventos (idempotente por
 * eventId) y devuelve el resultado de cada uno + la versión de catálogo vigente.
 *   { events: PosEvent[] } → { results }
 * La réplica (catálogo, precios, cajeros) la refresca la caja con /bootstrap cada
 * pocos minutos mientras hay conexión.
 */
import { NextRequest, NextResponse } from 'next/server'
import { processPosEvents, touchPosDevice } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const body = (await req.json().catch(() => null)) as { events?: unknown } | null
  if (!body || !Array.isArray(body.events)) return posError(400, 'invalid', 'Lote inválido.')
  if (body.events.length > 200) return posError(413, 'too_large', 'Máximo 200 eventos por lote.')
  const results = await processPosEvents(a.db, a.device, body.events as never, { credit: a.credit })
  const pendingAfter = Math.max(0, Number(req.headers.get('merkiai-pos-pending') ?? 0) - results.filter((r) => r.status !== 'error').length)
  await touchPosDevice(a.db, a.device.id, { pending: pendingAfter, appVersion: req.headers.get('merkiai-pos-app'), contract: a.contract }).catch(() => undefined)
  return NextResponse.json({ results }, { headers: { 'cache-control': 'no-store' } })
}
