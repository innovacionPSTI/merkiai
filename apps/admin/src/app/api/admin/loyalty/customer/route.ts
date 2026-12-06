/**
 * HU-167 · Puntos de un cliente (panel): GET ?email= → { customer, balance, entries }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { findLoyaltyCustomerByEmail, getLoyaltyBalance, listLoyaltyLedger } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await verticalAccess('clientes', FEATURES.LOYALTY)
  if (!g) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const email = req.nextUrl.searchParams.get('email') ?? ''
  const customer = await findLoyaltyCustomerByEmail(g.db, g.user.tenantId, email)
  if (!customer) return NextResponse.json({ error: 'No hay un cliente con ese correo.' }, { status: 404 })
  const [balance, entries] = await Promise.all([
    getLoyaltyBalance(g.db, g.user.tenantId, customer.id),
    listLoyaltyLedger(g.db, g.user.tenantId, customer.id, 50),
  ])
  return NextResponse.json({ customer, balance, entries })
}
