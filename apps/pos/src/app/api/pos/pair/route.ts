/**
 * POST /api/pos/pair { code, appVersion } — HU-428 · canjea el código de un solo
 * uso por la credencial de la caja (se entrega una vez) y la clave de datos.
 */
import { NextRequest, NextResponse } from 'next/server'
import { tenantFromPairingCode, pairPosDevice, checkRateLimit, logAudit } from '@merkiai/database'
import { POS_CONTRACT_VERSION, normalizePairingCode } from '@merkiai/database/pos'
import { getPosDb, tenantPosFeatures } from '@/lib/server/db'
import { posError } from '@/lib/server/device'

export const dynamic = 'force-dynamic'

const FAIL = 'No se pudo emparejar. Verifica el código o solicita uno nuevo.'

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { code?: unknown; appVersion?: unknown }
  const code = typeof body.code === 'string' ? normalizePairingCode(body.code) : ''
  const tenantId = tenantFromPairingCode(code)
  if (!tenantId) return posError(400, 'invalid', FAIL)
  const db = getPosDb(tenantId, 'pos-pairing')
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const rl = await checkRateLimit(db, { tenantId, bucket: 'pos.pair', ident: ip, windowSecs: 600, max: 10, lockSecs: 1800 }).catch(() => ({ allowed: true }))
  if (!rl.allowed) return posError(429, 'rate_limited', 'Demasiados intentos. Espera unos minutos.')
  const plan = await tenantPosFeatures(tenantId)
  if (!plan.pos) return posError(400, 'invalid', FAIL)
  const r = await pairPosDevice(db, tenantId, code, { appVersion: typeof body.appVersion === 'string' ? body.appVersion : null, contract: POS_CONTRACT_VERSION })
  // Respuesta única para cualquier fallo: no revela si el código existe, venció, ya
  // se usó o la caja está revocada (evita sondear códigos). El motivo queda en el log.
  if ('reason' in r) { console.warn('[pos.pair] rechazado', { tenantId, reason: r.reason }); return posError(400, 'invalid', FAIL) }
  await logAudit(db, { tenantId, actorEmail: `pos:${r.device.prefix}`, actorRole: 'pos', action: 'pos.device_paired', entity: 'pos_device', entityId: r.device.id, summary: `Caja ${r.device.prefix} emparejada`, metadata: { ip } })
  return NextResponse.json({ token: r.token, device: r.device, dataKey: r.dataKey, contract: POS_CONTRACT_VERSION }, { headers: { 'cache-control': 'no-store' } })
}
