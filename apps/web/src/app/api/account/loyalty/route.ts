/**
 * HU-167 · Mis puntos (solo del cliente autenticado).
 *   GET  → { enabled, program, balance, entries, storeCredit, currency }
 *   POST { points, key } → canje atómico a saldo a favor (RPC redeem_loyalty_points)
 * El saldo resultante se aplica en el checkout con «usar saldo a favor» (HU-148).
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  getLoyaltyProgram, getLoyaltyBalance, listLoyaltyLedger, redeemLoyaltyPoints, getStoreCreditBalance,
  findCustomerIdByStackId, checkRateLimit, logAudit,
} from '@merkiai/database'
import { FEATURES, resolveFeature } from '@merkiai/tenancy'
import { stackServerApp } from '@/stack'
import { resolveTenant } from '@/lib/tenant-context'
import { getMachineDb } from '@/lib/machine-db'
import { getApiPricing } from '@/lib/request-pricing'

export const dynamic = 'force-dynamic'

async function context() {
  const user = await stackServerApp.getUser().catch(() => null)
  if (!user?.id) return null
  const { tenantId, entitlements } = await resolveTenant()
  if (!resolveFeature(entitlements, FEATURES.LOYALTY)) return { tenantId, disabled: true as const }
  const db = getMachineDb(tenantId)
  const customerId = await findCustomerIdByStackId(user.id, db)
  return { tenantId, db, customerId, email: user.primaryEmail ?? '' }
}

export async function GET() {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if ('disabled' in ctx) return NextResponse.json({ enabled: false })
  const program = await getLoyaltyProgram(ctx.db, ctx.tenantId)
  if (!program.enabled) return NextResponse.json({ enabled: false })
  const currency = (await getApiPricing(ctx.tenantId)).baseCurrency
  if (!ctx.customerId) return NextResponse.json({ enabled: true, program, balance: 0, entries: [], storeCredit: 0, currency })
  const [balance, entries, storeCredit] = await Promise.all([
    getLoyaltyBalance(ctx.db, ctx.tenantId, ctx.customerId),
    listLoyaltyLedger(ctx.db, ctx.tenantId, ctx.customerId, 30),
    getStoreCreditBalance(ctx.customerId, ctx.db).catch(() => 0),
  ])
  return NextResponse.json({ enabled: true, program, balance, entries, storeCredit, currency })
}

export async function POST(req: NextRequest) {
  const ctx = await context()
  if (!ctx) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  if ('disabled' in ctx || !ctx.customerId) return NextResponse.json({ ok: false, reason: 'disabled' }, { status: 403 })
  const rl = await checkRateLimit(ctx.db, { tenantId: ctx.tenantId, bucket: 'loyalty.redeem', ident: ctx.customerId, windowSecs: 60, max: 5, lockSecs: 300 }).catch(() => ({ allowed: true }))
  if (!rl.allowed) return NextResponse.json({ ok: false, reason: 'rate_limited' }, { status: 429 })
  const body = (await req.json().catch(() => ({}))) as { points?: unknown; key?: unknown }
  const points = Number(body.points)
  const key = typeof body.key === 'string' && /^[A-Za-z0-9_-]{8,100}$/.test(body.key) ? body.key : ''
  if (!Number.isInteger(points) || points <= 0 || !key) return NextResponse.json({ ok: false, reason: 'invalid' }, { status: 400 })
  const r = await redeemLoyaltyPoints(ctx.db, { tenantId: ctx.tenantId, customerId: ctx.customerId, points, idempotencyKey: key })
  if (!r.ok) return NextResponse.json(r, { status: r.reason === 'error' ? 500 : 400 })
  if (!r.duplicate) {
    await logAudit(ctx.db, {
      tenantId: ctx.tenantId, actorEmail: ctx.email, actorRole: 'customer', action: 'loyalty.redeem', entity: 'customer', entityId: ctx.customerId,
      summary: `Canje de ${r.points} puntos por saldo a favor`, metadata: { points: r.points, credit: r.credit },
    }).catch(() => undefined)
  }
  return NextResponse.json(r)
}
