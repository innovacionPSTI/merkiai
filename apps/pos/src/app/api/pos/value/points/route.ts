/**
 * POST /api/pos/value/points { key, customerId, points, due }
 * HU-500 · canje de puntos en la caja: pasan a saldo a favor y se aplica a la
 * venta con la misma clave (si la venta no se completa, `value_void` lo devuelve
 * como saldo a favor del cliente).
 */
import { NextRequest, NextResponse } from 'next/server'
import { posRedeemPoints } from '@merkiai/database'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

const REASONS: Record<string, string> = {
  disabled: 'El programa de puntos no está activo.',
  min: 'No alcanza el mínimo de puntos para canjear.',
  balance: 'El cliente no tiene puntos suficientes.',
  customer: 'Cliente no encontrado.',
}

export async function POST(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const b = (await req.json().catch(() => null)) as { key?: unknown; customerId?: unknown; points?: unknown; due?: unknown } | null
  const key = String(b?.key ?? '')
  const points = Math.trunc(Number(b?.points ?? 0)), due = Number(b?.due ?? 0)
  const customerId = typeof b?.customerId === 'string' ? b.customerId.slice(0, 64) : ''
  if (!/^[0-9a-f-]{36}$/i.test(key) || !customerId || !(points > 0) || !(due > 0)) return posError(400, 'invalid', 'Datos del canje inválidos.')
  try {
    const r = await posRedeemPoints(a.db, a.device, { key, customerId, points, due })
    if (!r.ok) return posError(409, r.reason, REASONS[r.reason] ?? 'No se pudo canjear los puntos.')
    return NextResponse.json(r)
  } catch {
    return posError(502, 'redeem_failed', 'No se pudo canjear los puntos; intenta de nuevo.')
  }
}
