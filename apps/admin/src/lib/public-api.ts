/**
 * HU-165 · Autenticación de la API pública v1 (`Authorization: Bearer mk_…`).
 * La llave trae el tenant; se valida su hash con el cliente RLS de ESA tienda
 * (sin service-role), se exige el permiso del recurso y un límite distribuido
 * de 120 peticiones/minuto por llave.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { tenantFromApiKey, verifyApiKey, checkRateLimit, type ApiScope, type Db } from '@merkiai/database'
import { getAdminDb } from './admin-db'

export type ApiAuth = { ok: true; tenantId: string; db: Db; keyId: number } | { ok: false; res: NextResponse }

export const apiError = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store' } })

export async function authenticateApi(req: NextRequest, scope: ApiScope): Promise<ApiAuth> {
  const raw = req.headers.get('authorization') ?? ''
  const key = raw.startsWith('Bearer ') ? raw.slice(7).trim() : ''
  const tenantId = key ? tenantFromApiKey(key) : null
  if (!tenantId) return { ok: false, res: apiError(401, 'unauthorized', 'Falta una llave de API válida (Authorization: Bearer mk_…).') }
  const db = getAdminDb(tenantId, 'api-publica')
  const rec = await verifyApiKey(db, tenantId, key).catch(() => null)
  if (!rec) return { ok: false, res: apiError(401, 'unauthorized', 'Llave de API inválida o revocada.') }
  if (!rec.scopes.includes(scope)) return { ok: false, res: apiError(403, 'forbidden', `La llave no tiene el permiso ${scope}.`) }
  const rl = await checkRateLimit(db, { tenantId, bucket: 'api.v1', ident: String(rec.id), windowSecs: 60, max: 120, lockSecs: 120 }).catch(() => ({ allowed: true }))
  if (!rl.allowed) return { ok: false, res: apiError(429, 'rate_limited', 'Demasiadas peticiones; intenta en un minuto.') }
  return { ok: true, tenantId, db, keyId: rec.id }
}

export const intParam = (v: string | null) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null }
export const isoParam = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)
