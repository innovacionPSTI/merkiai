/**
 * POST /api/pos/pair { code, appVersion } — HU-428 · canjea el código de un solo
 * uso por la credencial de la caja (se entrega una vez) y la clave de datos.
 */
import { NextRequest, NextResponse } from 'next/server'
import { tenantFromPairingCode, pairPosDevice, checkRateLimit, logAudit, getPosSettings } from '@merkiai/database'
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
  // HU-494 · dos límites y falla cerrada: por IP (10 / 10 min) y por tienda desde
  // cualquier IP (30 / 15 min, frena intentos distribuidos). Si el contador no
  // responde, se rechaza el intento en lugar de dejarlo pasar.
  const byIp = await checkRateLimit(db, { tenantId, bucket: 'pos.pair', ident: ip, windowSecs: 600, max: 10, lockSecs: 1800 }).catch(() => null)
  if (!byIp?.allowed) return posError(429, 'rate_limited', 'Demasiados intentos. Espera unos minutos.')
  const byTenant = await checkRateLimit(db, { tenantId, bucket: 'pos.pair.tenant', ident: 'all', windowSecs: 900, max: 30, lockSecs: 900 }).catch(() => null)
  if (byTenant?.justLocked) await logAudit(db, { tenantId, actorEmail: 'pos:pairing', actorRole: 'pos', action: 'pos.pairing_locked', entity: 'pos_device', summary: 'Emparejamiento bloqueado por exceso de intentos', metadata: { ip } }).catch(() => undefined)
  if (!byTenant?.allowed) return posError(429, 'rate_limited', 'Demasiados intentos. Espera unos minutos.')
  const plan = await tenantPosFeatures(tenantId)
  if (!plan.pos) return posError(400, 'invalid', FAIL)
  const settings = await getPosSettings(db, tenantId).catch(() => null)
  const r = await pairPosDevice(db, tenantId, code, { appVersion: typeof body.appVersion === 'string' ? body.appVersion : null, contract: POS_CONTRACT_VERSION, requireApproval: settings?.approveNewDevices === true })
  // Respuesta única para cualquier fallo: no revela si el código existe, venció, ya
  // se usó o la caja está revocada (evita sondear códigos). El motivo queda en el log.
  if ('reason' in r) { console.warn('[pos.pair] rechazado', { tenantId, reason: r.reason }); return posError(400, 'invalid', FAIL) }
  await logAudit(db, { tenantId, actorEmail: `pos:${r.device.prefix}`, actorRole: 'pos', action: 'pos.device_paired', entity: 'pos_device', entityId: r.device.id, summary: settings?.approveNewDevices ? `Caja ${r.device.prefix} emparejada (pendiente de aprobación)` : `Caja ${r.device.prefix} emparejada`, metadata: { ip } })
  return NextResponse.json({ token: r.token, device: r.device, dataKey: r.dataKey, contract: POS_CONTRACT_VERSION }, { headers: { 'cache-control': 'no-store' } })
}
