/**
 * E25 · Autenticación de la caja: `Authorization: Bearer pos_…` + cabecera de
 * contrato. Devuelve la caja, su cliente RLS y el plan, o una respuesta de error
 * (`revoked`/`unpaired` hacen que la caja borre sus datos, ADR-015 §2.3 y §7.11).
 */
import { NextResponse } from 'next/server'
import { tenantFromPosToken, authenticatePosDevice, isSupportedPosContract, checkRateLimit, type AuthedDevice } from '@merkiai/database'
import { POS_CONTRACT_VERSION } from '@merkiai/database/pos'
import { getPosDb, tenantPosFeatures } from './db'

export type DeviceCtx = { device: AuthedDevice; db: ReturnType<typeof getPosDb>; dineIn: boolean; credit: boolean; contract: number }

export const posError = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store' } })

export async function authDevice(req: Request): Promise<DeviceCtx | { res: NextResponse }> {
  const contract = Number(req.headers.get('merkiai-pos-contract') ?? POS_CONTRACT_VERSION)
  if (!isSupportedPosContract(contract)) return { res: posError(426, 'update_required', 'Actualiza la caja: esta versión ya no es compatible.') }
  const raw = req.headers.get('authorization') ?? ''
  const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : ''
  const tenantId = token ? tenantFromPosToken(token) : null
  if (!tenantId) return { res: posError(401, 'unauthorized', 'Caja sin emparejar.') }
  const db = getPosDb(tenantId)
  const device = await authenticatePosDevice(db, tenantId, token).catch(() => null)
  if (!device) return { res: posError(401, 'unauthorized', 'Credencial de caja inválida.') }
  if ('awaiting' in device) return { res: posError(403, 'awaiting_approval', 'Esta caja espera la aprobación de un administrador.') }
  if ('revoked' in device) return { res: device.unpaired
    ? posError(403, 'unpaired', 'Esta caja se desemparejó; vuelve a emparejarla con un código nuevo.')
    : posError(403, 'revoked', 'Esta caja fue revocada desde el panel.') }
  const rl = await checkRateLimit(db, { tenantId, bucket: 'pos.device', ident: String(device.id), windowSecs: 60, max: 240, lockSecs: 60 }).catch(() => ({ allowed: true }))
  if (!rl.allowed) return { res: posError(429, 'rate_limited', 'Demasiadas solicitudes; espera un momento.') }
  const plan = await tenantPosFeatures(tenantId)
  if (!plan.pos) return { res: posError(403, 'plan', 'El plan de la tienda no incluye el punto de venta.') }
  return { device, db, dineIn: plan.dineIn, credit: plan.credit, contract }
}
