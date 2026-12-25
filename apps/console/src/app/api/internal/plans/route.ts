/**
 * E29 · HU-529 · Planes activos para el panel («Disponible en el plan X»).
 * Solo nombre, precio y features (sin límites ni matriz de roles). Protegido por
 * `x-internal-secret`, igual que el resto de rutas internas.
 */
import { NextRequest, NextResponse } from 'next/server'
import { platformDb } from '@/lib/platform-db'
import { hasInternalSecret } from '@/lib/auth'
import { listPlanRows } from '@merkiai/database/platform/tenants'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!hasInternalSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const rows = await listPlanRows(platformDb(), { columns: 'key, name, price_cents, currency, features', activeOnly: true })
  return NextResponse.json({ plans: rows })
}
