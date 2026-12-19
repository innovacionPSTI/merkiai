/** GET /api/pos/goal?operator=ID&period=YYYY-MM — HU-512 · avance del asesor en su meta del mes (en línea). */
import { NextRequest, NextResponse } from 'next/server'
import { posOperatorGoal, listMarkets, defaultMarket } from '@merkiai/database'
import { isGoalPeriod, goalPeriodOf } from '@merkiai/database/pos'
import { currencyDecimals } from '@merkiai/i18n'
import { authDevice, posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const a = await authDevice(req)
  if ('res' in a) return a.res
  const operatorId = Number(req.nextUrl.searchParams.get('operator'))
  if (!Number.isInteger(operatorId) || operatorId <= 0) return posError(400, 'invalid', 'Asesor inválido.')
  const p = req.nextUrl.searchParams.get('period')
  const period = isGoalPeriod(p) ? p : goalPeriodOf(new Date())
  const market = defaultMarket(await listMarkets(a.db, a.device.tenantId).catch(() => []))
  const goal = await posOperatorGoal(a.db, a.device, operatorId, period, currencyDecimals((market.currency || 'COP').toUpperCase())).catch(() => null)
  return NextResponse.json({ goal }, { headers: { 'cache-control': 'no-store' } })
}
