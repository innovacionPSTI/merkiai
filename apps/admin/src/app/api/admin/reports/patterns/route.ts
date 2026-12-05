/**
 * HU-142 · Patrones de compra agregados (sin clientes individuales).
 *   GET ?days=30|90|180|365[&format=csv]
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminDb } from '@/lib/admin-db'
import { getPurchasePatterns, patternsToCsv } from '@merkiai/database'

export const dynamic = 'force-dynamic'
const DAYS = [30, 90, 180, 365]

export async function GET(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if (!userCanAccess(adminUser, 'pedidos')) return NextResponse.json({ error: 'No autorizado' }, { status: 403 })
  const d = Number(req.nextUrl.searchParams.get('days'))
  const days = DAYS.includes(d) ? d : 90
  const patterns = await getPurchasePatterns(getAdminDb(adminUser.tenantId), adminUser.tenantId, days)
  if (req.nextUrl.searchParams.get('format') === 'csv') {
    return new NextResponse(`﻿${patternsToCsv(patterns)}`, {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="patrones-${days}d.csv"` },
    })
  }
  return NextResponse.json(patterns)
}
