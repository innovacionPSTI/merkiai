/** POST /api/pos/kitchen/[ref] { status } — HU-424 · la cocina marca la comanda (en preparación, lista, entregada). */
import { NextRequest, NextResponse } from 'next/server'
import { processPosEvents } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'
import { randomUUID } from 'crypto'

export async function POST(req: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const ref = (await params).ref
  const body = (await req.json().catch(() => ({}))) as { status?: unknown }
  if (!/^[0-9a-f-]{36}$/i.test(ref) || !['preparing', 'ready', 'served'].includes(String(body.status))) return posError(400, 'invalid', 'Datos inválidos.')
  const [r] = await processPosEvents(a.db, a.device, [{ eventId: randomUUID(), type: 'kitchen_status', occurredAt: new Date().toISOString(), payload: { ticketRef: ref, status: body.status } } as never])
  return NextResponse.json(r)
}
