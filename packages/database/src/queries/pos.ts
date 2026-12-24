/**
 * E25 · ADR-015 · POS en el servidor: credenciales de caja, emparejamiento,
 * cajeros con PIN derivado, réplica para la caja (catálogo, cajeros, mesas,
 * clientes con autorización), procesamiento idempotente de eventos de
 * sincronización y datos del panel (cajas, sesiones, tablero y alertas).
 *
 * Todo con el cliente RLS del tenant (máquina para la caja, panel para el admin).
 * Las ventas son pedidos (`channel = 'pos'`): heredan ledger, reportes, webhooks,
 * fidelización y facturación electrónica.
 */
import { createHash, pbkdf2Sync, randomBytes, randomInt } from 'crypto'
import type { Db } from '../client'
import { sealCredentials, openCredentials } from '../lib/secret-box'
import { applyStockForOrder, restoreStockForOrder, restoreStockForLines, getStockForVariants, legacyUnits, type VariantStock as VariantStockRow } from '../lib/stock'
import { resolveVariantConsumptions } from './sale-ledger'
import { appendMovement } from './stock-movements'
import { insertOrderRow, patchTenantOrder } from './orders'
import { patchCustomerRow, insertCustomerRow } from './customers'
import { traceOfLine, recordSaleTraces, returnSerials, recordReceiveTraces } from './stock-traces'
import { listMarkets, defaultMarket } from './markets'
import { getStoreEmailSettings } from './store-config'
import { listPriceLists, getPriceListItems, selectApplicableLists, resolveEffectivePrice } from './price-lists'
import { getTaxSetup, getVariantTaxClasses, computeOrderTaxes } from './taxes'
import { computeTax } from './market-pricing'
import { createReturn, setReturnStatus } from './returns'
import { registerRefund, completeRefund, getOrderRefund, executeGatewayRefund } from './refunds'
import { resolveActivePayment } from '../providers/payment/resolve'
import { gatewayFromInstance } from '../providers/payment'
import type { PaymentGateway } from '../providers/payment/types'
import { logAudit } from './audit'
import { objectsToCsv } from '../lib/csv'
import { createReceivableDocument, registerPayment } from './receivables'
import { getGiftCardByCode, isGiftCardRedeemable, getStoreCreditBalance, redeemStoreValue, refundStoreValue } from './gift-cards'
import { listActivePromotions, computePromotions } from './promotions'
import { getCouponByCode, validateCoupon, incrementCouponUsage } from './coupons'
import { getLoyaltyProgram, getLoyaltyBalance, redeemLoyaltyPoints, recordLoyaltyEntry } from './loyalty'
import { resolveEmailConfig } from '../lib/email-config'
import { sendTemplatedEmail } from '../lib/email'
import { recordEmail } from './email-log'
import { currencyDecimals } from '@merkiai/i18n'
import {
  POS_SUPPORTED_CONTRACTS, computeSaleTotals, validateSalePayload, priceMismatches, nextDevicePrefix, expectedByMethod, cashDifference,
  posAlerts, roundMoney, summarizeCustomerOrders, benefitsMismatch, benefitsAmount, loyaltyBase, posPointsEarned, posCouponAmount, exchangeCredit, creditCheck, webReturnMethods, webReturnBlocked, webReturnCredit, validateAisle, validateLineTrace, normalizeTraceCode, isIsoDate, expiryStatus, type LineTrace, type TrackingMode, mergeScanLines, validateStockLines, countAdjustments, MAX_STOCK_LINES, normalizeScaleBarcode, normalizeQrPayment, type QrPaymentConfig, WEIGHT_UNITS, type ScaleBarcodeConfig, type WeightUnit, goalPeriodRange, goalProgress, netSalesBySalesperson, buildLocationGoals, type LocationGoalRow, operatorInScope, locationInScope, type PosGoal, type PosGoalRow, ticketSeqOf, NON_CASH_TENDERS, normalizePosSettings, posSalesByDayAndMethod, TENDER_METHODS,
  type PosEvent, type PosEventResult, type SalePayload, type ExchangePayload, type ReceivablePaymentPayload, type LayawayPayload, type CashInMethod, type ValueVoidPayload, type PickupDeliverPayload, type PosPickupOrder, type WebReturnPayload, type PosWebReturnOrder, type StockReceivePayload, type StockCountPayload, type PosExpectedStock, type PosCustomerHistory, type ReturnPayload, type CashOpenPayload, type CashClosePayload,
  type CashMovementPayload, type CustomerCreatePayload, type KitchenTicketPayload, type KitchenStatusPayload,
  type PosCatalogItem, type PosOperator, type PosTable, type PosCustomer, type PosConfig, type PeripheralConfig, type TenderMethod,
  type OperatorRole, type PosAlert, type PosCoupon, type PosLoyalty, type PosSettings, type PosReportRow, type PosModifierGroup,
} from '../pos/domain'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

// ── Credenciales ─────────────────────────────────────────────────────────────

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const hexTenant = (tenantId: string) => tenantId.replace(/-/g, '').toLowerCase()
const uuidFromHex = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`

/** Credencial de caja: `pos_<tenant>_<secreto>` (solo se guarda su hash). */
export function newPosDeviceToken(tenantId: string): string {
  return `pos_${hexTenant(tenantId)}_${randomBytes(24).toString('base64url')}`
}

export function tenantFromPosToken(token: string): string | null {
  const m = /^pos_([0-9a-f]{32})_[A-Za-z0-9_-]{20,}$/.exec(token)
  return m ? uuidFromHex(m[1]) : null
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Código de emparejamiento de un solo uso: `MKP-<tenant>-<8 caracteres>`. */
export function newPairingCode(tenantId: string): string {
  let s = ''
  for (let i = 0; i < 8; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return `MKP-${hexTenant(tenantId)}-${s}`
}

export function tenantFromPairingCode(code: string): string | null {
  const m = /^MKP-([0-9a-f]{32})-[A-Z2-9]{8}$/.exec(code.trim())
  return m ? uuidFromHex(m[1]) : null
}

export const PIN_ITERATIONS = 120_000

/** Valida el formato del PIN (4 a 8 dígitos, no triviales). PURA. */
export function validatePin(pin: string): string | null {
  if (!/^\d{4,8}$/.test(pin)) return 'El PIN debe tener entre 4 y 8 dígitos.'
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) return 'El PIN es demasiado fácil de adivinar.'
  return null
}

/** Derivación lenta del PIN (la caja la recalcula con WebCrypto para validarlo sin conexión). */
export function hashPin(pin: string, saltB64: string, iterations = PIN_ITERATIONS): string {
  return pbkdf2Sync(pin, Buffer.from(saltB64, 'base64'), iterations, 32, 'sha256').toString('base64')
}

// ── Panel: cajas ─────────────────────────────────────────────────────────────

export interface PosDeviceRow {
  id: number; location_id: number; name: string; prefix: string; status: 'pending' | 'active' | 'revoked' | 'blocked'
  peripherals: PeripheralConfig; app_version: string | null; contract_version: number | null; pending_events: number
  last_seen_at: string | null; paired_at: string | null; revoked_at: string | null; created_at: string
  location_name?: string | null
}

const DEVICE_COLS = 'id, location_id, name, prefix, status, peripherals, app_version, contract_version, pending_events, last_seen_at, paired_at, revoked_at, created_at'

export async function listPosDevices(db: Db, tenantId: string): Promise<PosDeviceRow[]> {
  const { data } = await t(db).from('pos_devices').select(DEVICE_COLS).eq('tenant_id', tenantId).order('id')
  const rows = (data ?? []) as PosDeviceRow[]
  const ids = [...new Set(rows.map((r) => r.location_id))]
  if (ids.length) {
    const { data: locs } = await t(db).from('locations').select('id, name').in('id', ids)
    const m = new Map(((locs ?? []) as Array<{ id: number; name: string }>).map((l) => [l.id, l.name]))
    for (const r of rows) r.location_name = m.get(r.location_id) ?? null
  }
  return rows
}

/** Límites del plan (HU-427): cajas emparejadas y sedes con POS. PURA. */
export function posLimitCheck(devices: Array<Pick<PosDeviceRow, 'status' | 'location_id'>>, newLocationId: number, limits: { maxDevices: number | null; maxLocations: number | null }): string | null {
  const live = devices.filter((d) => d.status !== 'revoked')
  if (limits.maxDevices != null && live.length >= limits.maxDevices) return `Tu plan permite ${limits.maxDevices} caja(s). Revoca una o amplía el plan.`
  const locs = new Set(live.map((d) => d.location_id))
  if (limits.maxLocations != null && !locs.has(newLocationId) && locs.size >= limits.maxLocations) return `Tu plan permite POS en ${limits.maxLocations} sede(s). Amplía el plan para activar otra sede.`
  return null
}

export async function createPosDevice(db: Db, tenantId: string, input: { locationId: number; name: string }): Promise<PosDeviceRow> {
  const name = input.name.trim().slice(0, 60)
  if (name.length < 2) throw new Error('Escribe el nombre de la caja.')
  const { data: existing } = await t(db).from('pos_devices').select('prefix').eq('tenant_id', tenantId)
  const prefix = nextDevicePrefix(((existing ?? []) as Array<{ prefix: string }>).map((r) => r.prefix))
  const { data, error } = await t(db).from('pos_devices').insert({
    tenant_id: tenantId, location_id: input.locationId, name, prefix, data_key: sealCredentials({ dek: randomBytes(32).toString('base64') }),
  }).select(DEVICE_COLS).single()
  if (error) throw new Error('No se pudo crear la caja.')
  return data as PosDeviceRow
}

/** Emite un código de emparejamiento (15 min, un solo uso); anula los anteriores. */
export async function issuePairingCode(db: Db, tenantId: string, deviceId: number, ttlMinutes = 15): Promise<{ code: string; expiresAt: string }> {
  const { data: dev } = await t(db).from('pos_devices').select('id, status').eq('tenant_id', tenantId).eq('id', deviceId).maybeSingle()
  if (!dev) throw new Error('Caja no encontrada.')
  if ((dev as { status: string }).status === 'revoked') throw new Error('La caja está revocada; crea una nueva.')
  // HU-493 · una caja activa se desempareja primero (así el equipo anterior borra sus datos).
  if (['active', 'awaiting_approval'].includes((dev as { status: string }).status)) throw new Error('La caja está emparejada con un equipo; desemparéjala primero.')
  await t(db).from('pos_pairing_codes').delete().eq('tenant_id', tenantId).eq('device_id', deviceId).is('used_at', null)
  const code = newPairingCode(tenantId)
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString()
  const { error } = await t(db).from('pos_pairing_codes').insert({ tenant_id: tenantId, device_id: deviceId, code_hash: sha256(code), expires_at: expiresAt })
  if (error) throw new Error('No se pudo generar el código.')
  return { code, expiresAt }
}

export async function revokePosDevice(db: Db, tenantId: string, deviceId: number): Promise<void> {
  const { error } = await t(db).from('pos_devices').update({ status: 'revoked', revoked_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', deviceId)
  if (error) throw new Error('No se pudo revocar la caja.')
  await t(db).from('pos_pairing_codes').delete().eq('tenant_id', tenantId).eq('device_id', deviceId).is('used_at', null)
}

/**
 * HU-493 · Desempareja una caja: vuelve a «Sin emparejar» conservando nombre, sede,
 * prefijo y numeración, para emparejarla luego en este u otro equipo. La credencial
 * del equipo se conserva SOLO para que, al contactar, reciba `unpaired` y borre sus
 * datos; deja de autorizar cualquier operación. Bloquea si hay un turno abierto o
 * (opcional) eventos pendientes, salvo `force` (equipo dañado o perdido).
 */
export type UnpairResult = { ok: true } | { ok: false; blocked: 'open_session' | 'pending_events'; message: string }

export async function unpairPosDevice(db: Db, tenantId: string, deviceId: number, opts: { force?: boolean; checkPending?: boolean } = {}): Promise<UnpairResult> {
  const { data: dev } = await t(db).from('pos_devices').select('id, status, pending_events').eq('tenant_id', tenantId).eq('id', deviceId).maybeSingle()
  if (!dev) throw new Error('Caja no encontrada.')
  const d = dev as { id: number; status: string; pending_events: number | null }
  if (d.status === 'revoked') throw new Error('La caja está revocada; crea una nueva.')
  if (d.status === 'pending') throw new Error('La caja ya está sin emparejar.')
  if (!opts.force) {
    const { data: open } = await t(db).from('cash_sessions').select('id').eq('tenant_id', tenantId).eq('device_id', deviceId).eq('status', 'open').limit(1)
    if (open?.length) return { ok: false, blocked: 'open_session', message: 'La caja tiene un turno abierto: ciérralo con arqueo antes de desemparejar.' }
    if (opts.checkPending !== false && Number(d.pending_events ?? 0) > 0) return { ok: false, blocked: 'pending_events', message: 'La caja tiene ventas sin sincronizar.' }
  }
  const { error } = await t(db).from('pos_devices').update({ status: 'pending', paired_at: null }).eq('tenant_id', tenantId).eq('id', deviceId)
  if (error) throw new Error('No se pudo desemparejar la caja.')
  await t(db).from('pos_pairing_codes').delete().eq('tenant_id', tenantId).eq('device_id', deviceId).is('used_at', null)
  return { ok: true }
}

/** HU-494 · aprueba una caja emparejada que esperaba aprobación. */
export async function approvePosDevice(db: Db, tenantId: string, deviceId: number): Promise<void> {
  const { data } = await t(db).from('pos_devices').update({ status: 'active' }).eq('tenant_id', tenantId).eq('id', deviceId).eq('status', 'awaiting_approval').select('id')
  if (!data?.length) throw new Error('La caja no está pendiente de aprobación.')
}

/** ¿El operador es un supervisor activo de la tienda? (autoriza acciones de la caja). */
export async function isActivePosSupervisor(db: Db, tenantId: string, operatorId: number): Promise<boolean> {
  if (!Number.isInteger(operatorId) || operatorId <= 0) return false
  const { data } = await t(db).from('pos_operators').select('id').eq('tenant_id', tenantId).eq('id', operatorId).eq('role', 'supervisor').eq('active', true).maybeSingle()
  return !!data
}

export function normalizePeripherals(input: Record<string, unknown>): PeripheralConfig {
  const p = (input.printer ?? {}) as Record<string, unknown>
  const d = (input.drawer ?? {}) as Record<string, unknown>
  const s = (input.scanner ?? {}) as Record<string, unknown>
  const sc = (input.scale ?? {}) as Record<string, unknown>
  const tm = (input.terminal ?? {}) as Record<string, unknown>
  const url = (v: unknown) => (typeof v === 'string' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?(\/[\w\-./]*)?$/.test(v) ? v : undefined)
  const width = [32, 42, 48].includes(Number(p.width)) ? (Number(p.width) as 32 | 42 | 48) : 42
  return {
    printer: { adapter: (['browser', 'agent', 'none'] as const).find((x) => x === p.adapter) ?? 'browser', width, agentUrl: url(p.agentUrl) },
    drawer: { adapter: (['agent', 'none'] as const).find((x) => x === d.adapter) ?? 'none', agentUrl: url(d.agentUrl) },
    scanner: { adapter: (['keyboard', 'camera', 'none'] as const).find((x) => x === s.adapter) ?? 'keyboard' },
    // HU-510 · báscula por puerto serie: velocidad estándar y comando corto opcional (p. ej. «W»).
    scale: {
      adapter: (['serial', 'none'] as const).find((x) => x === sc.adapter) ?? 'none',
      baudRate: [1200, 2400, 4800, 9600, 19200, 38400].includes(Number(sc.baudRate)) ? Number(sc.baudRate) : 9600,
      ...(typeof sc.command === 'string' && /^[A-Za-z0-9$#@!?]{0,4}$/.test(sc.command) && sc.command ? { command: sc.command } : {}),
    },
    // HU-506 · datáfono por el agente local (solo localhost, como la impresora).
    terminal: { adapter: (['agent', 'none'] as const).find((x) => x === tm.adapter) ?? 'none', agentUrl: url(tm.agentUrl) },
  }
}

export async function setPosDevicePeripherals(db: Db, tenantId: string, deviceId: number, peripherals: PeripheralConfig): Promise<void> {
  const { error } = await t(db).from('pos_devices').update({ peripherals }).eq('tenant_id', tenantId).eq('id', deviceId)
  if (error) throw new Error('No se pudo guardar la configuración.')
}

// ── Panel: cajeros ───────────────────────────────────────────────────────────

export interface PosOperatorRow { id: number; name: string; role: OperatorRole; location_ids: number[] | null; active: boolean; created_at: string }

export async function listPosOperators(db: Db, tenantId: string): Promise<PosOperatorRow[]> {
  const { data } = await t(db).from('pos_operators').select('id, name, role, location_ids, active, created_at').eq('tenant_id', tenantId).order('name')
  return (data ?? []) as PosOperatorRow[]
}

export async function createPosOperator(db: Db, tenantId: string, input: { name: string; role: OperatorRole; pin: string; locationIds?: number[] | null }): Promise<PosOperatorRow> {
  const name = input.name.trim().slice(0, 60)
  if (name.length < 2) throw new Error('Escribe el nombre del cajero.')
  // HU-490 · el asesor no entra a la caja: no lleva PIN.
  const role: OperatorRole = input.role === 'supervisor' ? 'supervisor' : input.role === 'seller' ? 'seller' : 'cashier'
  let pin: { pin_salt: string | null; pin_hash: string | null } = { pin_salt: null, pin_hash: null }
  if (role !== 'seller') {
    const bad = validatePin(input.pin)
    if (bad) throw new Error(bad)
    const salt = randomBytes(16).toString('base64')
    pin = { pin_salt: salt, pin_hash: hashPin(input.pin, salt) }
  }
  const { data, error } = await t(db).from('pos_operators').insert({
    tenant_id: tenantId, name, role,
    ...pin, pin_iterations: PIN_ITERATIONS, location_ids: input.locationIds?.length ? input.locationIds : null,
  }).select('id, name, role, location_ids, active, created_at').single()
  if (error) throw new Error('No se pudo crear el cajero.')
  return data as PosOperatorRow
}

export async function updatePosOperator(db: Db, tenantId: string, id: number, patch: { name?: string; role?: OperatorRole; pin?: string; active?: boolean; locationIds?: number[] | null }): Promise<void> {
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined) { const n = patch.name.trim().slice(0, 60); if (n.length < 2) throw new Error('Nombre inválido.'); row.name = n }
  if (patch.role !== undefined) {
    // HU-495 · cambiar de rol: el asesor no lleva PIN; pasar de asesor a cajero/supervisor lo exige.
    const role: OperatorRole = patch.role === 'supervisor' ? 'supervisor' : patch.role === 'seller' ? 'seller' : 'cashier'
    row.role = role
    if (role === 'seller') Object.assign(row, { pin_salt: null, pin_hash: null })
    else if (patch.pin === undefined) {
      const { data: cur } = await t(db).from('pos_operators').select('pin_hash').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
      if (!cur) throw new Error('Cajero no encontrado.')
      if (!(cur as { pin_hash: string | null }).pin_hash) throw new Error('Asigna un PIN para este rol.')
    }
  }
  if (patch.active !== undefined) row.active = !!patch.active
  if (patch.locationIds !== undefined) row.location_ids = patch.locationIds?.length ? patch.locationIds : null
  if (patch.pin !== undefined && row.role !== 'seller') {
    const bad = validatePin(patch.pin)
    if (bad) throw new Error(bad)
    const salt = randomBytes(16).toString('base64')
    Object.assign(row, { pin_salt: salt, pin_hash: hashPin(patch.pin, salt), pin_iterations: PIN_ITERATIONS })
  }
  const { error } = await t(db).from('pos_operators').update(row).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo actualizar el cajero.')
}

// ── Panel: mesas ─────────────────────────────────────────────────────────────

export async function listPosTables(db: Db, tenantId: string, locationId?: number): Promise<Array<PosTable & { location_id: number; active: boolean }>> {
  let q = t(db).from('pos_tables').select('id, label, seats, location_id, active').eq('tenant_id', tenantId).order('label')
  if (locationId) q = q.eq('location_id', locationId)
  const { data } = await q
  return (data ?? []) as Array<PosTable & { location_id: number; active: boolean }>
}

export async function createPosTable(db: Db, tenantId: string, input: { locationId: number; label: string; seats: number }): Promise<void> {
  const label = input.label.trim().slice(0, 20)
  if (!label) throw new Error('Escribe el nombre de la mesa.')
  const { error } = await t(db).from('pos_tables').insert({ tenant_id: tenantId, location_id: input.locationId, label, seats: Math.max(1, Math.min(50, Math.trunc(input.seats) || 4)) })
  if (error) throw new Error(String(error.message ?? '').includes('duplicate') ? 'Ya existe una mesa con ese nombre en la sede.' : 'No se pudo crear la mesa.')
}

export async function deletePosTable(db: Db, tenantId: string, id: number): Promise<void> {
  await t(db).from('pos_tables').update({ active: false }).eq('tenant_id', tenantId).eq('id', id)
}

/** Siembra mesas por defecto para una sede (preset «Punto de venta», HU-427). Idempotente. */
export async function seedPosTables(db: Db, tenantId: string, locationId: number, count: number): Promise<number> {
  const existing = await listPosTables(db, tenantId, locationId)
  const have = new Set(existing.map((x) => x.label))
  let created = 0
  for (let i = 1; i <= Math.min(Math.max(0, count), 60); i++) {
    const label = `Mesa ${i}`
    if (have.has(label)) continue
    await createPosTable(db, tenantId, { locationId, label, seats: 4 }).then(() => { created++ }, () => undefined)
  }
  return created
}

// ── Caja: emparejar, autenticar, réplica ─────────────────────────────────────

export type PairResult =
  | { ok: true; token: string; device: { id: number; name: string; prefix: string; locationId: number; tenantId: string }; dataKey: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'used' | 'revoked' }

export async function pairPosDevice(db: Db, tenantId: string, code: string, info: { appVersion?: string | null; contract?: number | null; requireApproval?: boolean }): Promise<PairResult> {
  const { data: pc } = await t(db).from('pos_pairing_codes').select('id, device_id, expires_at, used_at').eq('tenant_id', tenantId).eq('code_hash', sha256(code.trim())).maybeSingle()
  if (!pc) return { ok: false, reason: 'invalid' }
  const p = pc as { id: number; device_id: number; expires_at: string; used_at: string | null }
  if (p.used_at) return { ok: false, reason: 'used' }
  if (Date.parse(p.expires_at) < Date.now()) return { ok: false, reason: 'expired' }
  const { data: dev } = await t(db).from('pos_devices').select('id, name, prefix, location_id, status, data_key').eq('tenant_id', tenantId).eq('id', p.device_id).maybeSingle()
  if (!dev) return { ok: false, reason: 'invalid' }
  const d = dev as { id: number; name: string; prefix: string; location_id: number; status: string; data_key: unknown }
  if (d.status === 'revoked') return { ok: false, reason: 'revoked' }
  const { data: claimed } = await t(db).from('pos_pairing_codes').update({ used_at: new Date().toISOString() }).eq('id', p.id).is('used_at', null).select('id')
  if (!claimed?.length) return { ok: false, reason: 'used' }
  const token = newPosDeviceToken(tenantId)
  await t(db).from('pos_devices').update({ token_hash: sha256(token), status: info.requireApproval ? 'awaiting_approval' : 'active', paired_at: new Date().toISOString(), app_version: info.appVersion?.slice(0, 40) ?? null, contract_version: info.contract ?? null }).eq('id', d.id)
  const dek = String(openCredentials(d.data_key).dek ?? '')
  return { ok: true, token, device: { id: d.id, name: d.name, prefix: d.prefix, locationId: d.location_id, tenantId }, dataKey: dek }
}

export interface AuthedDevice { id: number; name: string; prefix: string; locationId: number; tenantId: string; status: string; peripherals: PeripheralConfig; dataKey: string }

export async function authenticatePosDevice(db: Db, tenantId: string, token: string): Promise<AuthedDevice | { revoked: true; unpaired?: boolean } | { awaiting: true } | null> {
  const { data } = await t(db).from('pos_devices').select('id, name, prefix, location_id, status, peripherals, data_key').eq('tenant_id', tenantId).eq('token_hash', sha256(token)).maybeSingle()
  if (!data) return null
  const d = data as { id: number; name: string; prefix: string; location_id: number; status: string; peripherals: PeripheralConfig; data_key: unknown }
  if (d.status === 'revoked' || d.status === 'blocked') return { revoked: true }
  // HU-493 · desemparejada: el equipo debe borrar sus datos y volver a emparejar.
  if (d.status === 'pending') return { revoked: true, unpaired: true }
  // HU-494 · emparejada pero sin aprobar: no recibe datos ni vende.
  if (d.status === 'awaiting_approval') return { awaiting: true }
  return { id: d.id, name: d.name, prefix: d.prefix, locationId: d.location_id, tenantId, status: d.status, peripherals: d.peripherals ?? {}, dataKey: String(openCredentials(d.data_key).dek ?? '') }
}

/** Registra el contacto de la caja (último contacto, pendientes que reporta, versión). */
export async function touchPosDevice(db: Db, deviceId: number, info: { pending?: number; appVersion?: string | null; contract?: number | null }): Promise<void> {
  await t(db).from('pos_devices').update({
    last_seen_at: new Date().toISOString(),
    ...(info.pending != null ? { pending_events: Math.max(0, Math.trunc(info.pending)) } : {}),
    ...(info.appVersion ? { app_version: info.appVersion.slice(0, 40) } : {}),
    ...(info.contract ? { contract_version: info.contract } : {}),
  }).eq('id', deviceId)
}

export const isSupportedPosContract = (v: number) => POS_SUPPORTED_CONTRACTS.includes(v)

const optionsOf = (attrs: unknown): Record<string, string> | null => {
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return null
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(attrs as Record<string, unknown>)) if (v != null && v !== '' && typeof v !== 'object') out[k] = String(v)
  return Object.keys(out).length ? out : null
}

/**
 * E25 · HU-481 · Disponible en una sede para variantes con inventario por sede
 * (E18): variante → disponible. Solo incluye las que tienen presencia en el libro.
 */
async function locationAvailability(db: Db, variantIds: number[], locationId: number): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  if (!variantIds.length) return out
  const cons = await resolveVariantConsumptions(db, variantIds).catch(() => [])
  const byItem = new Map<number, number[]>()
  for (const c of cons) if (c.finished_stock_item_id != null) byItem.set(c.finished_stock_item_id, [...(byItem.get(c.finished_stock_item_id) ?? []), c.variant_id])
  if (!byItem.size) return out
  const { data } = await t(db).from('stock_item_available').select('stock_item_id, location_id, available').in('stock_item_id', [...byItem.keys()]).eq('location_id', locationId)
  for (const r of (data ?? []) as Array<{ stock_item_id: number; available: number | string }>) {
    for (const v of byItem.get(r.stock_item_id) ?? []) out.set(v, (out.get(v) ?? 0) + Number(r.available ?? 0))
  }
  return out
}

/** E25 · HU-482 · Disponible por sede de unas variantes (consulta en línea desde la caja). */
export async function posStockByLocation(db: Db, tenantId: string, variantIds: number[]): Promise<Array<{ variantId: number; total: number | null; byLocation: Array<{ locationId: number; name: string; available: number }> }>> {
  const ids = [...new Set(variantIds.filter((v) => Number.isInteger(v) && v > 0))].slice(0, 50)
  if (!ids.length) return []
  const [{ data: vrows }, cons, { data: locs }] = await Promise.all([
    t(db).from('product_variants').select('id, stock').in('id', ids),
    resolveVariantConsumptions(db, ids).catch(() => []),
    t(db).from('locations').select('id, name').eq('tenant_id', tenantId).eq('active', true),
  ])
  const names = new Map(((locs ?? []) as Array<{ id: number; name: string }>).map((l) => [l.id, l.name]))
  const itemOf = new Map<number, number>()
  for (const c of cons) if (c.finished_stock_item_id != null) itemOf.set(c.variant_id, c.finished_stock_item_id)
  const { data: avail } = itemOf.size ? await t(db).from('stock_item_available').select('stock_item_id, location_id, available').in('stock_item_id', [...new Set(itemOf.values())]) : { data: [] }
  const rows = (avail ?? []) as Array<{ stock_item_id: number; location_id: number | null; available: number | string }>
  return ((vrows ?? []) as Array<{ id: number; stock: number | null }>).map((v) => {
    const item = itemOf.get(v.id)
    const per = new Map<number, number>()
    for (const r of rows) if (r.stock_item_id === item && r.location_id != null) per.set(r.location_id, (per.get(r.location_id) ?? 0) + Number(r.available ?? 0))
    const byLocation = [...per].filter(([id]) => names.has(id)).map(([locationId, available]) => ({ locationId, name: names.get(locationId)!, available })).sort((a, b) => b.available - a.available)
    return { variantId: v.id, total: byLocation.length ? byLocation.reduce((n, x) => n + x.available, 0) : v.stock, byLocation }
  })
}

const variantLabelOf = (attrs: unknown, weight: string | null) => {
  if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) return Object.values(attrs as Record<string, unknown>).filter(Boolean).join(' / ')
  return weight ?? ''
}

export interface PosBootstrap {
  config: PosConfig
  catalog: PosCatalogItem[]
  catalogVersion: string
  operators: PosOperator[]
  tables: PosTable[]
  customers: PosCustomer[]
  dataKey: string
  /** HU-493 · último consecutivo de tiquete de esta caja (al re-emparejar no se repiten). */
  ticketSeq: number
}

export async function buildPosBootstrap(db: Db, device: AuthedDevice, opts: { dineIn: boolean; credit?: boolean; customerMonths?: number } = { dineIn: false }): Promise<PosBootstrap> {
  const tenantId = device.tenantId
  const [markets, store, { data: loc }, { data: products }, lists, { data: ops }, { data: brand }] = await Promise.all([
    listMarkets(db, tenantId).catch(() => []),
    getStoreEmailSettings(db).catch(() => null),
    t(db).from('locations').select('id, name').eq('id', device.locationId).maybeSingle(),
    t(db).from('products').select('id, name, active, images, category_id, category:categories(name), variants:product_variants(id, price, stock, sku, active, attributes, weight, image_url)').eq('tenant_id', tenantId).eq('active', true).limit(5000),
    listPriceLists(db, { activeOnly: true }).catch(() => []),
    t(db).from('pos_operators').select('id, name, role, pin_salt, pin_hash, pin_iterations, location_ids').eq('tenant_id', tenantId).eq('active', true),
    // HU-525 · el acento del panel (Configuración → Apariencia) también pinta la caja.
    t(db).from('admin_config').select('accent_color').eq('tenant_id', tenantId).maybeSingle(),
  ])
  const market = defaultMarket(markets)
  const currency = (market.currency || 'COP').toUpperCase()
  const settings = await getPosSettings(db, tenantId)

  // Listas de precio por canal «pos» o por la sede (HU-407).
  const applicable = selectApplicableLists(lists, { channel: 'pos', location: String(device.locationId) })
  const items = (await Promise.all(applicable.map((l) => getPriceListItems(db, l.id).catch(() => [])))).flat()
  const priority = new Map(applicable.map((l) => [l.id, l.priority]))
  const { data: stockRows } = await t(db).from('products').select('id, allow_backorder').eq('tenant_id', tenantId)
  const backorder = new Map(((stockRows ?? []) as Array<{ id: number; allow_backorder: boolean }>).map((r) => [r.id, !!r.allow_backorder]))

  const allVariantIds = ((products ?? []) as Array<{ variants: Array<{ id: number }> }>).flatMap((p) => (p.variants ?? []).map((v) => v.id))
  const atLocation = await locationAvailability(db, allVariantIds, device.locationId).catch(() => new Map<number, number>())
  const catalog: PosCatalogItem[] = []
  for (const p of (products ?? []) as Array<{ id: number; name: string; images: unknown; category_id: number | null; category: { name: string } | null; variants: Array<{ id: number; price: number; stock: number | null; sku: string | null; active: boolean; attributes: unknown; weight: string | null; image_url: string | null }> }>) {
    const img = Array.isArray(p.images) && typeof p.images[0] === 'string' ? (p.images[0] as string) : null
    for (const v of p.variants ?? []) {
      if (v.active === false) continue
      catalog.push({
        variantId: v.id, productId: p.id, name: p.name, variantLabel: variantLabelOf(v.attributes, v.weight), sku: v.sku, barcode: v.sku,
        price: resolveEffectivePrice(Number(v.price), { productId: p.id, variantId: v.id, items, listPriority: priority }),
        stock: atLocation.get(v.id) ?? v.stock, allowBackorder: backorder.get(p.id) ?? false, category: p.category?.name ?? null, image: v.image_url ?? img,
        options: optionsOf(v.attributes), categoryId: p.category_id ?? null,
      })
    }
  }
  // HU-510 · venta por peso y PLU de báscula (consulta aparte: sin la migración 122 la caja sigue igual).
  if (allVariantIds.length) {
    const { data: wrows, error: werr } = await t(db).from('product_variants').select('id, sold_by_weight, weight_unit, scale_plu').eq('tenant_id', tenantId).or('sold_by_weight.eq.true,scale_plu.not.is.null')
    if (!werr) {
      const byId = new Map(((wrows ?? []) as Array<{ id: number; sold_by_weight: boolean; weight_unit: string | null; scale_plu: string | null }>).map((r) => [r.id, r]))
      for (const c of catalog) {
        const w = byId.get(c.variantId)
        if (!w) continue
        if (w.sold_by_weight) c.byWeight = (WEIGHT_UNITS as string[]).includes(String(w.weight_unit)) ? (w.weight_unit as WeightUnit) : 'kg'
        if (w.scale_plu) c.plu = w.scale_plu
      }
    }
  }
  // HU-511 · modo de trazabilidad (consulta aparte: sin la migración 124 la caja sigue igual).
  if (allVariantIds.length) {
    const { data: trows, error: terr } = await t(db).from('product_variants').select('id, tracking').eq('tenant_id', tenantId).neq('tracking', 'none')
    if (!terr) {
      const mode = new Map(((trows ?? []) as Array<{ id: number; tracking: TrackingMode }>).map((r) => [r.id, r.tracking]))
      for (const c of catalog) { const m = mode.get(c.variantId); if (m) c.tracking = m }
    }
  }
  // HU-491 · modificadores activos de los productos del catálogo.
  const modifierGroups: Record<number, PosModifierGroup[]> = {}
  const productIds = [...new Set(catalog.map((c) => c.productId))]
  if (productIds.length) {
    const { data: groups } = await t(db).from('modifier_groups').select('id, product_id, name, min_select, max_select, required, order_index').eq('tenant_id', tenantId).eq('active', true).in('product_id', productIds).order('order_index')
    const g = (groups ?? []) as Array<{ id: number; product_id: number; name: string; min_select: number; max_select: number; required: boolean }>
    if (g.length) {
      const { data: opts } = await t(db).from('modifier_options').select('id, group_id, name, price_delta, order_index').eq('tenant_id', tenantId).eq('active', true).in('group_id', g.map((x) => x.id)).order('order_index')
      const byGroup = new Map<number, Array<{ id: number; name: string; priceDelta: number }>>()
      for (const o of (opts ?? []) as Array<{ id: number; group_id: number; name: string; price_delta: number }>) byGroup.set(o.group_id, [...(byGroup.get(o.group_id) ?? []), { id: o.id, name: o.name, priceDelta: Number(o.price_delta) }])
      for (const x of g) {
        const options = byGroup.get(x.id) ?? []
        if (!options.length) continue
        ;(modifierGroups[x.product_id] ??= []).push({ id: x.id, name: x.name, min: x.min_select, max: x.max_select, required: x.required, options })
      }
    }
  }
  // HU-499 / HU-500 · promociones activas y programa de puntos (fallan abiertos: sin ellos se vende igual).
  const [promotions, loyaltyProgram] = await Promise.all([
    listActivePromotions(db).catch(() => []),
    getLoyaltyProgram(db, tenantId).catch(() => null),
  ])
  const loyalty: PosLoyalty | null = loyaltyProgram?.enabled ? { spendPerPoint: loyaltyProgram.spendPerPoint, pointValue: loyaltyProgram.pointValue, minRedeemPoints: loyaltyProgram.minRedeemPoints } : null
  const catalogVersion = sha256(JSON.stringify(catalog.map((c) => [c.variantId, c.price]))).slice(0, 16)

  const operators: PosOperator[] = ((ops ?? []) as Array<{ id: number; name: string; role: OperatorRole; pin_salt: string; pin_hash: string; pin_iterations: number; location_ids: number[] | null }>)
    .filter((o) => !o.location_ids?.length || o.location_ids.includes(device.locationId))
    .map((o) => ({ id: o.id, name: o.name, role: o.role, pinSalt: o.pin_salt ?? '', pinHash: o.pin_hash ?? '', pinIterations: o.pin_iterations }))

  const tables = opts.dineIn ? (await listPosTables(db, tenantId, device.locationId)).filter((x) => x.active).map(({ id, label, seats }) => ({ id, label, seats })) : []

  // HU-429 · solo clientes con autorización vigente y actividad reciente; campos mínimos.
  const months = opts.customerMonths ?? settings.customerRetentionMonths
  const since = new Date(Date.now() - months * 30 * 86400_000).toISOString()
  const { data: cust } = await t(db).from('customers').select('id, name, email, phone, document_type, document_number, credit_limit, updated_at').eq('tenant_id', tenantId).not('data_consent_at', 'is', null).gte('updated_at', since).order('updated_at', { ascending: false }).limit(3000)
  const custRows = (cust ?? []) as Array<{ id: string; name: string | null; email: string; phone: string | null; document_type: string | null; document_number: string | null; credit_limit: number | null }>
  // HU-457 · cupo y deuda abierta (solo si el plan incluye cartera).
  const debts = new Map<string, number>()
  if (opts.credit && custRows.length) {
    const { data: bal } = await t(db).from('receivable_party_balances').select('party_id, balance').in('party_id', custRows.map((c) => c.id)).gt('balance', 0)
    for (const b of (bal ?? []) as Array<{ party_id: string; balance: number }>) debts.set(b.party_id, Number(b.balance))
  }
  const customers: PosCustomer[] = custRows.map((c) => ({
    id: c.id, name: c.name, documentType: c.document_type, documentNumber: c.document_number, email: c.email.endsWith('.invalid') ? null : c.email, phone: c.phone, storeCredit: 0, points: 0,
    ...(opts.credit ? { creditLimit: c.credit_limit == null ? null : Number(c.credit_limit), debt: debts.get(c.id) ?? 0 } : {}),
  }))

  return {
    config: {
      storeName: store?.store_name ?? 'Tienda', locationId: device.locationId, locationName: (loc as { name?: string } | null)?.name ?? 'Sede',
      currency, decimals: currencyDecimals(currency), pricesIncludeTax: market.tax_included ?? true, maxDiscountPct: settings.maxDiscountPct, dineIn: opts.dineIn, credit: !!opts.credit, tipPercents: settings.tipPercents, receiptHeader: settings.receiptHeader, blindCount: settings.blindCount, requireSalesperson: settings.requireSalesperson, accentColor: (brand as { accent_color?: string | null } | null)?.accent_color ?? null, closeRequiresSupervisor: settings.closeRequiresSupervisor, modifierGroups, locale: String(market.default_locale || 'es'),
      lockAfterMinutes: settings.lockAfterMinutes, maxPinAttempts: settings.maxPinAttempts, customerRetentionMonths: months, peripherals: device.peripherals ?? {}, receiptFooter: settings.receiptFooter,
      promotions, loyalty, scaleBarcode: settings.scaleBarcode, qrPayment: settings.qrPayment,
    },
    catalog, catalogVersion, operators, tables, customers, dataKey: device.dataKey,
    ticketSeq: await lastTicketSeq(db, device).catch(() => 0),
  }
}

/** Mayor consecutivo de tiquete registrado para la caja (`<prefijo>-000123` → 123). */
async function lastTicketSeq(db: Db, device: Pick<AuthedDevice, 'id' | 'tenantId' | 'prefix'>): Promise<number> {
  const { data } = await t(db).from('orders').select('pos_ticket').eq('tenant_id', device.tenantId).eq('pos_device_id', device.id).like('pos_ticket', `${device.prefix}-%`).order('pos_ticket', { ascending: false }).limit(1)
  return ticketSeqOf(device.prefix, (data as Array<{ pos_ticket: string | null }> | null)?.[0]?.pos_ticket ?? null)
}

// ── Sincronización ───────────────────────────────────────────────────────────

interface SyncCtx { db: Db; device: AuthedDevice; actor: string; credit: boolean }

class Reject extends Error {}
const reject = (reason: string): never => { throw new Reject(reason) }

async function sessionByRef(ctx: SyncCtx, ref: string): Promise<{ id: number; status: string; opening_float: number } | null> {
  const { data } = await t(ctx.db).from('cash_sessions').select('id, status, opening_float').eq('tenant_id', ctx.device.tenantId).eq('client_ref', ref).maybeSingle()
  return (data as { id: number; status: string; opening_float: number } | null) ?? null
}

async function operatorById(ctx: SyncCtx, id: number | null | undefined): Promise<{ id: number; name: string; role: OperatorRole } | null> {
  if (!id) return null
  const { data } = await t(ctx.db).from('pos_operators').select('id, name, role').eq('tenant_id', ctx.device.tenantId).eq('id', id).maybeSingle()
  return (data as { id: number; name: string; role: OperatorRole } | null) ?? null
}

async function resolveCustomerId(ctx: SyncCtx, ref: string | null | undefined): Promise<{ id: string; name: string | null; email: string; phone: string | null } | null> {
  if (!ref) return null
  // Cliente creado sin conexión: su referencia es el eventId del alta.
  const { data: ev } = await t(ctx.db).from('pos_sync_events').select('result').eq('tenant_id', ctx.device.tenantId).eq('event_id', ref).maybeSingle()
  const id = (ev as { result?: { customerId?: string } } | null)?.result?.customerId ?? ref
  const { data } = await t(ctx.db).from('customers').select('id, name, email, phone').eq('tenant_id', ctx.device.tenantId).eq('id', id).maybeSingle()
  return (data as { id: string; name: string | null; email: string; phone: string | null } | null) ?? null
}

async function handleSale(ctx: SyncCtx, ev: PosEvent<SalePayload>, extra: { exchangeOf?: number } = {}): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const tenantId = device.tenantId
  const p = ev.payload
  const markets = await listMarkets(db, tenantId).catch(() => [])
  const market = defaultMarket(markets)
  const currency = (market.currency || 'COP').toUpperCase()
  const decimals = currencyDecimals(currency)
  const bad = validateSalePayload(p, decimals)
  if (bad) reject(bad)
  if (p.tenders.some((x) => (x.method === 'gift_card' || x.method === 'store_credit') && !x.reference)) reject('canje de saldo o tarjeta sin referencia')
  const session = await sessionByRef(ctx, p.sessionRef)
  if (!session) reject('sesión de caja desconocida')
  const operator = await operatorById(ctx, p.operatorId)
  if (!operator) reject('cajero desconocido')
  const supervisor = p.supervisorId ? await operatorById(ctx, p.supervisorId) : null
  const authorized = supervisor?.role === 'supervisor'
  const salesperson = p.salespersonId ? await operatorById(ctx, p.salespersonId) : null

  // HU-457 · parte a crédito: requiere cartera en el plan y un cliente.
  const creditAmount = roundMoney(p.tenders.filter((x) => x.method === 'credit').reduce((n, x) => n + x.amount, 0), decimals)
  if (creditAmount > 0 && !ctx.credit) reject('el plan no incluye ventas a crédito')
  if (creditAmount > 0 && !p.customerId) reject('la venta a crédito requiere un cliente')
  // HU-503 · pedido a otra sede: cliente obligatorio, otra sede activa y con existencias.
  const aisle = p.aisle ?? null
  const aisleBad = validateAisle(aisle, { deviceLocationId: device.locationId, hasCustomer: !!p.customerId, hasCredit: creditAmount > 0 })
  if (aisleBad) reject(aisleBad)

  const { data: existing } = await t(db).from('orders').select('id, order_number').eq('tenant_id', tenantId).eq('client_ref', ev.eventId).maybeSingle()
  if (existing) {
    const ex = existing as { id: number; order_number: string }
    const credit = creditAmount > 0 ? await ensureCreditDocument(ctx, ev, ex, creditAmount) : null
    return { orderId: ex.id, orderNumber: ex.order_number, duplicate: true, ...(credit ? { receivable: credit } : {}) }
  }

  const flags: string[] = []
  // HU-522 · si la tienda exige asesor y la venta llegó sin él (caja desactualizada), se acepta y se marca.
  if (!p.salespersonId && (await getPosSettings(db, tenantId).catch(() => null))?.requireSalesperson) flags.push('no_salesperson')
  // Precio contra el catálogo del servidor (ADR-015 §2.7): se acepta, pero se marca.
  const variantIds = [...new Set(p.lines.map((l) => l.variantId))]
  const { data: vrows } = await t(db).from('product_variants').select('id, price, product_id').in('id', variantIds)
  const lists = selectApplicableLists(await listPriceLists(db, { activeOnly: true }).catch(() => []), { channel: 'pos', location: String(device.locationId) })
  const lItems = (await Promise.all(lists.map((l) => getPriceListItems(db, l.id).catch(() => [])))).flat()
  const prio = new Map(lists.map((l) => [l.id, l.priority]))
  const serverPrices = new Map(((vrows ?? []) as Array<{ id: number; price: number; product_id: number }>).map((v) => [v.id, resolveEffectivePrice(Number(v.price), { productId: v.product_id, variantId: v.id, items: lItems, listPriority: prio })]))
  if (priceMismatches(p.lines, serverPrices).length && !authorized) flags.push('price_mismatch')
  // HU-499 · promociones y cupón recalculados en el servidor (sobre lo cobrado): si difieren, se marca.
  const benefits = await serverBenefits(db, p, variantIds, decimals).catch(() => null)
  if (benefits) flags.push(...benefitsMismatch(p, benefits))
  // HU-491 · modificadores: el ajuste de precio debe coincidir con el de la opción.
  const modIds = [...new Set(p.lines.flatMap((l) => (l.modifiers ?? []).map((m) => m.id).filter((x): x is number => Number.isInteger(x))))]
  let modRows: Array<{ id: number; price_delta: number; consume_stock_item_id: number | null; consume_qty: number | null }> = []
  if (modIds.length) {
    const { data } = await t(db).from('modifier_options').select('id, price_delta, consume_stock_item_id, consume_qty').eq('tenant_id', tenantId).in('id', modIds)
    modRows = (data ?? []) as typeof modRows
    const delta = new Map(modRows.map((m) => [m.id, Number(m.price_delta)]))
    if (!authorized && p.lines.some((l) => (l.modifiers ?? []).some((m) => m.id && Math.abs((delta.get(m.id) ?? m.priceDelta) - m.priceDelta) > 0.01))) flags.push('price_mismatch')
  }
  // Sobreventa: se vende igual (sin conexión no hay forma de saber) y se marca.
  const stock = await getStockForVariants(variantIds).catch(() => [])
  const need = new Map<number, number>()
  for (const l of p.lines) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.qty)
  if (stock.some((s) => !s.allow_backorder && s.stock < (need.get(s.variant_id) ?? 0))) flags.push('oversold')

  // HU-485 · los canjes de saldo/tarjeta deben existir (clave de intento) y cubrir lo declarado.
  const valueTenders = p.tenders.filter((x) => x.method === 'gift_card' || x.method === 'store_credit')
  if (valueTenders.length) {
    const keys = [...new Set(valueTenders.map((x) => `pos:${x.reference}`))]
    const { data: reds } = await t(db).from('store_value_redemptions').select('idempotency_key, status, gift_card_applied, store_credit_applied').eq('tenant_id', tenantId).in('idempotency_key', keys)
    const byKey = new Map(((reds ?? []) as Array<{ idempotency_key: string; status: string; gift_card_applied: number; store_credit_applied: number }>).map((r) => [r.idempotency_key, r]))
    for (const x of valueTenders) {
      const r = byKey.get(`pos:${x.reference}`)
      const got = r?.status === 'done' ? Number(x.method === 'gift_card' ? r.gift_card_applied : r.store_credit_applied) : 0
      if (got + 1 / 10 ** decimals < x.amount) { flags.push('value_mismatch'); break }
    }
  }
  const totals = computeSaleTotals(p.lines, p.discount ?? 0, p.tip ?? 0, p.tenders, decimals)
  const goods = roundMoney(totals.subtotal - totals.discount, decimals)
  // Impuestos: reglas por clase y sede (HU-149) o tarifa del mercado.
  let tax = { tax: 0, total: goods }
  let breakdown: unknown = null
  let lineRates: number[] = []
  const setup = await getTaxSetup(db, tenantId).catch(() => ({ active: false, rules: [], defaultClassId: null, classes: [] }))
  if (setup.active) {
    const classes = await getVariantTaxClasses(db, variantIds).catch(() => new Map<number, number | null>())
    const r = computeOrderTaxes({
      lines: p.lines.map((l) => ({ amount: l.qty * (l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0)), taxClassId: classes.get(l.variantId) ?? null })),
      shipping: 0, discount: totals.discount, destination: { country: market.countries?.[0] ?? 'CO' }, rules: setup.rules, defaultClassId: setup.defaultClassId,
      pricesIncludeTax: market.tax_included ?? true, decimals,
    })
    tax = { tax: r.tax, total: r.total }; breakdown = r.breakdown; lineRates = r.lineRates
  } else if (market.tax_rate) {
    tax = computeTax(goods, { tax_rate: market.tax_rate, tax_included: market.tax_included, currency })
  }
  if (!(market.tax_included ?? true) && tax.total !== goods) flags.push('tax_added')

  const customer = await resolveCustomerId(ctx, p.customerId)
  if (creditAmount > 0 && !customer) reject('cliente de la venta a crédito no encontrado')
  let source: { id: number; name: string } | null = null
  if (aisle) {
    if (!customer) reject('cliente del pedido a otra sede no encontrado')
    const { data: srcLoc } = await t(db).from('locations').select('id, name, active').eq('tenant_id', tenantId).eq('id', aisle.sourceLocationId).maybeSingle()
    if (!srcLoc || (srcLoc as { active?: boolean }).active === false) reject('la sede que despacha no existe o está inactiva')
    source = srcLoc as { id: number; name: string }
    const short = await aisleShortage(db, tenantId, p.lines, aisle.sourceLocationId)
    if (short.length) reject(`la sede ${source!.name} ya no tiene existencias suficientes`)
  }
  if (creditAmount > 0) {
    const { data: party } = await t(db).from('customers').select('credit_limit').eq('id', customer!.id).maybeSingle()
    const { data: bal } = await t(db).from('receivable_party_balances').select('balance').eq('party_id', customer!.id).maybeSingle()
    const limit = (party as { credit_limit: number | null } | null)?.credit_limit
    // La venta ya ocurrió en la caja: si supera el cupo se registra igual y se marca (la caja pide supervisor).
    if (!creditCheck(Number((bal as { balance?: number } | null)?.balance ?? 0), creditAmount, limit == null ? null : Number(limit)).ok) flags.push('credit_limit')
  }
  const { data: loc } = await t(db).from('locations').select('name').eq('id', device.locationId).maybeSingle()
  const { data: num, error: numErr } = await t(db).rpc('generate_order_number')
  if (numErr || !num) throw new Error('No se pudo generar el número de pedido')
  const items = p.lines.map((l, i) => ({
    variant_id: l.variantId, product_name: l.name, variant_label: [l.variantLabel, ...(l.modifiers ?? []).map((m) => m.name)].filter(Boolean).join(' · '),
    qty: l.qty, price: roundMoney(l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0), decimals),
    ...(lineRates[i] != null ? { tax_rate: lineRates[i] } : {}), ...(l.note ? { note: l.note.slice(0, 200) } : {}),
    ...(traceOfLine(l.trace) ? { trace: traceOfLine(l.trace) } : {}),
  }))
  const insertOrder = (row: Record<string, unknown>) => insertOrderRow(db, row)
  const row: Record<string, unknown> = {
    tenant_id: tenantId, order_number: num, client_ref: ev.eventId, channel: 'pos', pos_device_id: device.id, cash_session_id: session!.id,
    pos_operator_id: operator!.id, salesperson_id: salesperson?.id ?? operator!.id, pos_ticket: p.ticket, customer_id: customer?.id ?? null,
    ...(extra.exchangeOf ? { exchange_of: extra.exchangeOf } : {}),
    customer_name: customer?.name ?? 'Cliente de mostrador', customer_email: customer?.email ?? 'mostrador@pos.invalid', customer_phone: customer?.phone ?? null,
    shipping_addr: { address: (loc as { name?: string } | null)?.name ?? 'Punto de venta', city: '', department: '' },
    items, subtotal: totals.subtotal, shipping_cost: 0, discount: totals.discount, total: roundMoney(tax.total + totals.tip, decimals), tip_amount: totals.tip,
    currency, tax_amount: tax.tax, ...(breakdown ? { tax_breakdown: breakdown } : {}),
    payment_method: 'manual', payment_status: 'approved', status: 'delivered', fulfillment_method: 'pickup', fulfillment_location_id: device.locationId,
    pickup_location_id: device.locationId,
    // HU-503 · sale de otra sede: queda por despachar (envío) o por retirar en esta sede.
    ...(aisle ? {
      status: 'processing', fulfillment_method: aisle.method, fulfillment_location_id: aisle.sourceLocationId, fulfillment_routing: 'pos_aisle',
      pickup_location_id: aisle.method === 'pickup' ? device.locationId : null,
      ...(aisle.method === 'shipping' && aisle.address ? { shipping_addr: { address: aisle.address.address.trim().slice(0, 200), city: aisle.address.city.trim().slice(0, 80), department: (aisle.address.department ?? '').trim().slice(0, 80), ...(aisle.address.notes ? { notes: aisle.address.notes.trim().slice(0, 200) } : {}) } } : {}),
      customer_phone: (aisle.phone ?? '').trim().slice(0, 20) || customer?.phone || null,
      notes: `Pedido a otra sede desde la caja ${device.prefix} (despacha ${source?.name ?? ''})`.slice(0, 300),
    } : {}),
    billing: p.billing ?? null, table_label: p.tableLabel?.slice(0, 20) ?? null, pos_flags: flags,
    created_at: ev.occurredAt, ...discountFields(p, totals.discount, decimals),
  }
  let { data: order, error } = await insertOrder(row)
  // Sin e17/120 aplicada: se registra sin el desglose (el descuento total ya está en `discount`).
  if (error && String(error.message ?? '').includes('discount_detail')) {
    delete row.discount_detail
    ;({ data: order, error } = await insertOrder(row))
  }
  if (error) {
    if (String(error.message ?? '').includes('duplicate')) {
      const { data: again } = await t(db).from('orders').select('id, order_number').eq('tenant_id', tenantId).eq('client_ref', ev.eventId).maybeSingle()
      if (again) return { orderId: (again as { id: number }).id, orderNumber: (again as { order_number: string }).order_number, duplicate: true }
    }
    throw new Error(`No se pudo registrar la venta: ${error.message}`)
  }
  const o = order as { id: number; order_number: string }
  const change = totals.change
  let changeLeft = change
  await t(db).from('pos_tenders').insert(p.tenders.map((x) => {
    const c = x.method === 'cash' && changeLeft > 0 ? Math.min(changeLeft, x.amount) : 0
    changeLeft -= c
    return { tenant_id: tenantId, order_id: o.id, method: x.method, amount: roundMoney(x.amount, decimals), change: roundMoney(c, decimals), reference: x.reference?.slice(0, 60) ?? null }
  }))
  await applyStockForOrder(o.order_number).catch(() => undefined)
  // HU-511 · seriales y lotes vendidos (la venta ya ocurrió: lo dudoso se marca, no se rechaza).
  const traceFlags = await recordSaleTraces(db, tenantId, o.id, p.lines, aisle?.sourceLocationId ?? device.locationId).catch(() => [] as string[])
  if (traceFlags.length) await patchTenantOrder(db, tenantId, o.id, { pos_flags: [...new Set([...flags, ...traceFlags])] })
  // HU-491 · inventario de los modificadores (p. ej. «extra queso»), idempotente por evento.
  for (const [i, l] of p.lines.entries()) {
    for (const m of l.modifiers ?? []) {
      const row = modRows.find((r) => r.id === m.id)
      if (!row?.consume_stock_item_id || !row.consume_qty) continue
      await appendMovement(db, { tenant_id: tenantId, stock_item_id: row.consume_stock_item_id, location_id: aisle?.sourceLocationId ?? device.locationId, movement_type: 'sale', qty: Number(row.consume_qty) * l.qty, uom_factor: 1, reason: `Modificador ${m.name}`, ref_type: 'order', ref_id: o.order_number, op_key: `pos-mod:${ev.eventId}:${i}:${row.id}` }, { allowNegative: true }).catch(() => undefined)
    }
  }
  const credit = creditAmount > 0 ? await ensureCreditDocument(ctx, ev, o, creditAmount) : null
  // HU-499 · un uso del cupón por venta (la venta es idempotente: un reintento sale antes por `existing`).
  if (p.coupon?.code) await incrementCouponUsage(p.coupon.code.slice(0, 60), db).catch(() => undefined)
  // HU-500 · puntos de la venta (sin propina ni lo pagado con saldo de la tienda); único por pedido.
  const points = customer ? await earnPosPoints(db, tenantId, customer.id, o, loyaltyBase(totals.total, totals.tip, p.tenders)).catch(() => 0) : 0
  if (aisle) {
    // HU-503 · aviso al cliente («en preparación») y traza en auditoría.
    if (customer?.email) await notifyOrderEmail(db, tenantId, { customer_email: customer.email, customer_name: customer.name ?? 'Cliente', order_number: o.order_number, locale: null }, 'order.processing').catch(() => undefined)
    await logAudit(db, { tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'pos.aisle_order', entity: 'order', entityId: o.order_number, summary: `Pedido a otra sede desde caja ${device.prefix}: despacha ${source?.name ?? aisle.sourceLocationId} (${aisle.method === 'pickup' ? 'retiro en tienda' : 'envío'})`, metadata: { sourceLocationId: aisle.sourceLocationId, method: aisle.method } }).catch(() => undefined)
  }
  return { orderId: o.id, orderNumber: o.order_number, flags, ...(aisle ? { aisle: { source: source?.name ?? null, method: aisle.method } } : {}), ...(points ? { points } : {}), ...(credit ? { receivable: credit } : {}) }
}

/** HU-499 · promociones y cupón según el servidor, sobre las líneas tal como se cobraron. */
async function serverBenefits(db: Db, p: SalePayload, variantIds: number[], decimals: number): Promise<{ promotions: number; coupon: number | null }> {
  const lineTotal = (l: SalePayload['lines'][number]) => l.unitPrice + (l.modifiers ?? []).reduce((m, x) => m + x.priceDelta, 0)
  const subtotal = roundMoney(p.lines.reduce((n, l) => n + l.qty * lineTotal(l), 0), decimals)
  let promo = 0
  const promos = await listActivePromotions(db).catch(() => [])
  if (promos.length) {
    const { data } = await t(db).from('product_variants').select('id, product_id, products!inner(category_id)').in('id', variantIds)
    const meta = new Map(((data ?? []) as Array<{ id: number; product_id: number; products: { category_id: number | null } | Array<{ category_id: number | null }> }>).map((v) => {
      const prod = Array.isArray(v.products) ? v.products[0] : v.products
      return [v.id, { product_id: v.product_id, category_id: prod?.category_id ?? null }]
    }))
    const cart = p.lines.flatMap((l) => { const m = meta.get(l.variantId); return m ? [{ variant_id: l.variantId, ...m, qty: l.qty, price: lineTotal(l) }] : [] })
    promo = roundMoney(computePromotions(cart, promos).discount, decimals)
  }
  let coupon: number | null = null
  if (p.coupon?.code) {
    const c = await getCouponByCode(p.coupon.code.slice(0, 60), db).catch(() => null)
    const r = c ? validateCoupon(c, subtotal) : null
    coupon = r?.valid ? Math.min(roundMoney(r.discount, decimals), Math.max(0, subtotal - promo)) : null
  }
  return { promotions: promo, coupon }
}

/** HU-499 · desglose del descuento para el pedido (promociones, cupón y manual). */
function discountFields(p: SalePayload, discount: number, decimals: number): Record<string, unknown> {
  if (!p.promotions?.length && !p.coupon) return {}
  const auto = benefitsAmount(p)
  return {
    discount_detail: {
      promotions: (p.promotions ?? []).slice(0, 20).map((x) => ({ promotion_id: x.promotionId, name: String(x.name).slice(0, 80), amount: roundMoney(x.amount, decimals) })),
      ...(p.coupon ? { coupon: { code: p.coupon.code.slice(0, 60), amount: roundMoney(p.coupon.amount, decimals) } } : {}),
      manual: roundMoney(Math.max(0, discount - auto), decimals),
    },
    ...(p.coupon?.code ? { coupon_code: p.coupon.code.slice(0, 60) } : {}),
  }
}

/** HU-500 · registra los puntos de una venta del POS (único por pedido). Devuelve los puntos. */
async function earnPosPoints(db: Db, tenantId: string, customerId: string, order: { id: number; order_number: string }, base: number): Promise<number> {
  const prog = await getLoyaltyProgram(db, tenantId)
  if (!prog.enabled) return 0
  const pts = posPointsEarned(base, prog)
  if (pts <= 0) return 0
  // Duplicado (reintento o trigger anterior a e17/120): ya estaban registrados.
  await recordLoyaltyEntry(db, { tenantId, customerId, delta: pts, reason: 'earn', orderId: order.id, note: `Pedido ${order.order_number}` })
  return pts
}

/**
 * HU-457 · Documento de cartera por la parte a crédito de una venta POS. Una
 * línea libre (el inventario ya lo descontó la venta) y sin bloqueo por cupo:
 * la venta ya ocurrió. Idempotente por el eventId.
 */
async function ensureCreditDocument(ctx: SyncCtx, ev: PosEvent<SalePayload>, order: { id: number; order_number: string }, amount: number): Promise<string> {
  const customer = await resolveCustomerId(ctx, ev.payload.customerId)
  if (!customer) reject('cliente de la venta a crédito no encontrado')
  const doc = await createReceivableDocument(ctx.db, ctx.device.tenantId, {
    party_id: customer!.id, modality: 'credit_sale', client_ref: ev.eventId, order_id: order.id, allow_over_limit: true,
    lines: [{ kind: 'free', description: `Venta POS ${ev.payload.ticket} (${order.order_number})`, qty: 1, unit_price: amount }],
    location_id: ctx.device.locationId, notes: `Caja ${ctx.device.prefix} · tiquete ${ev.payload.ticket}`, created_by: ctx.actor,
  }, new Date(ev.occurredAt))
  return doc.number
}

// ── HU-485 · Saldo a favor y tarjetas de regalo en la caja (en línea) ─────────

/** Consulta de saldos para cobrar (requiere conexión). */
export async function posStoreValue(db: Db, tenantId: string, q: { customerId?: string | null; giftCardCode?: string | null; currency?: string | null }) {
  let storeCredit: number | null = null
  if (q.customerId) {
    const ctx = { db, device: { tenantId } } as unknown as SyncCtx
    const c = await resolveCustomerId(ctx, q.customerId)
    storeCredit = c ? Math.max(0, await getStoreCreditBalance(c.id, db)) : null
  }
  let giftCard: { id: number; balance: number; redeemable: boolean; reason: string | null } | null = null
  if (q.giftCardCode?.trim()) {
    const gc = await getGiftCardByCode(q.giftCardCode, db)
    if (gc) {
      const wrongCurrency = !!gc.currency && !!q.currency && gc.currency.toUpperCase() !== q.currency.toUpperCase()
      const ok = isGiftCardRedeemable(gc) && !wrongCurrency
      giftCard = { id: gc.id, balance: Number(gc.balance), redeemable: ok, reason: ok ? null : wrongCurrency ? 'otra moneda' : !gc.active ? 'inactiva' : Number(gc.balance) <= 0 ? 'sin saldo' : 'vencida' }
    }
  }
  // HU-500 · puntos del cliente (solo con programa activo).
  let points: { balance: number; pointValue: number; minRedeemPoints: number } | null = null
  if (q.customerId) {
    const ctx = { db, device: { tenantId } } as unknown as SyncCtx
    const c = await resolveCustomerId(ctx, q.customerId)
    const prog = c ? await getLoyaltyProgram(db, tenantId).catch(() => null) : null
    if (c && prog?.enabled) points = { balance: Math.max(0, await getLoyaltyBalance(db, tenantId, c.id)), pointValue: prog.pointValue, minRedeemPoints: prog.minRedeemPoints }
  }
  return { storeCredit, giftCard, points }
}

/**
 * HU-500 · canje de puntos en la caja: los puntos pasan a saldo a favor (RPC
 * atómica) y de inmediato se aplica ese saldo a la venta como «saldo a favor»
 * con la misma clave (el servidor lo verifica al sincronizar). Idempotente.
 */
export async function posRedeemPoints(db: Db, device: AuthedDevice, input: { key: string; customerId: string; points: number; due: number }) {
  if (!/^[0-9a-f-]{36}$/i.test(input.key)) throw new Error('clave inválida')
  const ctx = { db, device } as unknown as SyncCtx
  const customer = await resolveCustomerId(ctx, input.customerId)
  if (!customer) return { ok: false as const, reason: 'customer' as const }
  const r = await redeemLoyaltyPoints(db, { tenantId: device.tenantId, customerId: customer.id, points: input.points, idempotencyKey: `pos-pts:${input.key}` })
  if (!r.ok) return r
  const applied = await posRedeemValue(db, device, { key: input.key, customerId: input.customerId, giftCardId: null, giftAmount: 0, creditAmount: Math.min(r.credit, Math.max(0, input.due)) })
  return { ok: true as const, points: r.points, credit: r.credit, ...applied }
}

/** HU-499 · cupón para la caja (validado en línea; la caja recalcula el monto con el carrito). */
export async function posCouponCheck(db: Db, code: string, subtotal: number, currency: string | null): Promise<{ ok: true; coupon: PosCoupon; amount: number } | { ok: false; reason: string }> {
  const c = await getCouponByCode(code.trim().slice(0, 60), db).catch(() => null)
  if (!c) return { ok: false, reason: 'Cupón no válido.' }
  const own = (c as { currency?: string | null }).currency
  if (c.type === 'fixed' && own && currency && own.toUpperCase() !== currency.toUpperCase()) return { ok: false, reason: 'Cupón no válido.' }
  const r = validateCoupon(c, subtotal)
  if (r.valid === false) return { ok: false, reason: r.error }
  const coupon: PosCoupon = { code: c.code, type: c.type === 'percentage' ? 'percentage' : 'fixed', value: Number(c.value), minOrderAmount: Number(c.min_order_amount ?? 0) }
  return { ok: true, coupon, amount: posCouponAmount(coupon, subtotal) }
}

/**
 * Canje atómico e idempotente (clave = UUID que genera la caja). Devuelve lo
 * efectivamente aplicado; la caja lo usa como medio de pago con esa referencia.
 */
export async function posRedeemValue(db: Db, device: AuthedDevice, input: { key: string; customerId?: string | null; giftCardId?: number | null; giftAmount: number; creditAmount: number }) {
  if (!/^[0-9a-f-]{36}$/i.test(input.key)) throw new Error('clave inválida')
  const ctx = { db, device } as unknown as SyncCtx
  const customer = input.customerId ? await resolveCustomerId(ctx, input.customerId) : null
  const r = await redeemStoreValue(db, {
    tenantId: device.tenantId, giftCardId: input.giftCardId ?? null, giftCardAmount: Math.max(0, input.giftAmount), customerId: customer?.id ?? null,
    storeCreditAmount: customer ? Math.max(0, input.creditAmount) : 0, orderId: null, idempotencyKey: `pos:${input.key}`,
  })
  return r
}

async function handleValueVoid(ctx: SyncCtx, ev: PosEvent<ValueVoidPayload>): Promise<Record<string, unknown>> {
  const p = ev.payload
  if (!p?.key) reject('canje sin clave')
  // Solo se devuelve lo que realmente se aplicó con esa clave.
  const { data: red } = await t(ctx.db).from('store_value_redemptions').select('status, gift_card_applied, store_credit_applied').eq('tenant_id', ctx.device.tenantId).eq('idempotency_key', `pos:${p.key}`).maybeSingle()
  const r = red as { status: string; gift_card_applied: number; store_credit_applied: number } | null
  if (!r || r.status !== 'done') return { voided: false }
  const customer = p.customerId ? await resolveCustomerId(ctx, p.customerId) : null
  const gift = Math.min(Math.max(0, p.giftAmount), Number(r.gift_card_applied))
  const credit = Math.min(Math.max(0, p.creditAmount), Number(r.store_credit_applied))
  await refundStoreValue(ctx.db, { tenantId: ctx.device.tenantId, giftCardId: p.giftCardId ?? null, giftCardAmount: p.giftCardId ? gift : 0, customerId: customer?.id ?? null, storeCreditAmount: customer ? credit : 0 })
  await logAudit(ctx.db, { tenantId: ctx.device.tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'pos.value_void', entity: 'pos_device', entityId: ctx.device.id, summary: `Canje anulado (tarjeta ${gift}, saldo ${credit})`, metadata: { key: p.key, operatorId: p.operatorId } })
  return { voided: true, gift, credit }
}

const receivableMethod = (m: CashInMethod) => (m === 'card_terminal' ? 'card' : m === 'transfer' ? 'transfer' : 'cash') as 'cash' | 'card' | 'transfer'

/** HU-457 · Ingreso de caja (abono o anticipo) que suma al arqueo, por medio. */
async function recordCashIn(ctx: SyncCtx, ev: PosEvent, sessionRef: string, amount: number, method: CashInMethod, reason: string, operatorId: number) {
  const session = await sessionByRef(ctx, sessionRef)
  if (!session) reject('sesión de caja desconocida')
  const { data: mv } = await t(ctx.db).from('cash_movements').select('id').eq('tenant_id', ctx.device.tenantId).eq('client_ref', ev.eventId).maybeSingle()
  if (mv) return
  const { error } = await t(ctx.db).from('cash_movements').insert({ tenant_id: ctx.device.tenantId, session_id: session!.id, client_ref: ev.eventId, kind: 'in', method, amount, reason: reason.slice(0, 200), operator_id: operatorId, created_at: ev.occurredAt })
  if (error && !String(error.message).includes('duplicate')) throw new Error(error.message)
}

async function handleReceivablePayment(ctx: SyncCtx, ev: PosEvent<ReceivablePaymentPayload>): Promise<Record<string, unknown>> {
  const p = ev.payload
  if (!ctx.credit) reject('el plan no incluye cartera')
  if (!(p.amount > 0)) reject('monto inválido')
  if (!['cash', 'card_terminal', 'transfer'].includes(p.method)) reject('medio de pago inválido')
  if (!(await sessionByRef(ctx, p.sessionRef))) reject('sesión de caja desconocida')
  const customer = await resolveCustomerId(ctx, p.customerId)
  if (!customer) reject('cliente no encontrado')
  const r = await registerPayment(ctx.db, ctx.device.tenantId, {
    party_id: customer!.id, amount: p.amount, method: receivableMethod(p.method), reference: p.reference?.slice(0, 60) || `Caja ${ctx.device.prefix}`,
    note: 'Abono en caja', op_key: `pos:${ev.eventId}`, created_by: ctx.actor,
  }, new Date(ev.occurredAt))
  await recordCashIn(ctx, ev, p.sessionRef, p.amount, p.method, `Abono cartera · ${customer!.name ?? 'cliente'}`, p.operatorId)
  return { applied: r.applied, surplus: r.surplus }
}

// ── HU-509 · etiquetas con código de barras ─────────────────────────────────

/** Variantes activas para imprimir etiquetas (búsqueda por nombre o SKU). */
export async function listLabelVariants(db: Db, tenantId: string, q = '', limit = 60): Promise<Array<{ variantId: number; name: string; variantLabel: string; sku: string | null; price: number }>> {
  const term = q.trim().replace(/[%,()]/g, ' ').slice(0, 60).trim()
  let pq = t(db).from('products').select('id, name, variants:product_variants(id, price, sku, active, attributes, weight)').eq('tenant_id', tenantId).eq('active', true).order('name').limit(limit)
  if (term) {
    const { data: bySku } = await t(db).from('product_variants').select('product_id').ilike('sku', `%${term}%`).limit(limit)
    const ids = [...new Set(((bySku ?? []) as Array<{ product_id: number }>).map((r) => r.product_id))]
    pq = ids.length ? pq.or(`name.ilike.%${term}%,id.in.(${ids.join(',')})`) : pq.ilike('name', `%${term}%`)
  }
  const { data } = await pq
  const out: Array<{ variantId: number; name: string; variantLabel: string; sku: string | null; price: number }> = []
  for (const p of (data ?? []) as Array<{ id: number; name: string; variants: Array<{ id: number; price: number; sku: string | null; active: boolean; attributes: unknown; weight: string | null }> }>) {
    for (const v of p.variants ?? []) if (v.active !== false) out.push({ variantId: v.id, name: p.name, variantLabel: variantLabelOf(v.attributes, v.weight), sku: v.sku, price: Number(v.price) })
  }
  return out.slice(0, 200)
}

// HU-511 · seriales, lotes y vencimientos: viven en el dominio de inventario (queries/stock-traces, HU-197).

// ── HU-503 · pedir a otra sede ──────────────────────────────────────────────

/** Variantes con inventario por sede a las que no les alcanza en `locationId` (vacío = alcanza). */
async function aisleShortage(db: Db, tenantId: string, lines: Array<{ variantId: number; qty: number }>, locationId: number): Promise<number[]> {
  const stock = await posStockByLocation(db, tenantId, lines.map((l) => l.variantId))
  const need = new Map<number, number>()
  for (const l of lines) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.qty)
  return stock.filter((s) => s.byLocation.length && (s.byLocation.find((b) => b.locationId === locationId)?.available ?? 0) < (need.get(s.variantId) ?? 0)).map((s) => s.variantId)
}

// ── HU-501 · pedidos web con retiro en la sede ──────────────────────────────

const PICKUP_COLS = 'id, order_number, customer_name, customer_phone, total, currency, payment_status, status, created_at, items, channel, fulfillment_method, pickup_location_id, fulfillment_location_id, customer_email, locale, shipping_addr'
type PickupRow = { id: number; order_number: string; customer_name: string; customer_phone: string | null; total: number; currency?: string | null; payment_status: string; status: string; created_at: string; items: Array<{ product_name?: string; variant_label?: string; qty?: number }> | null; channel: string; fulfillment_method: string; pickup_location_id: number | null; fulfillment_location_id?: number | null; customer_email: string; locale?: string | null; shipping_addr?: { address?: string } | null }

const toPickup = (o: PickupRow): PosPickupOrder => ({
  id: o.id, orderNumber: o.order_number, customerName: o.customer_name, phoneTail: o.customer_phone ? o.customer_phone.replace(/\D/g, '').slice(-4) : null,
  total: Number(o.total), paid: o.payment_status === 'approved', status: o.status, createdAt: o.created_at,
  items: (o.items ?? []).map((i) => ({ name: [i.product_name, i.variant_label].filter(Boolean).join(' · '), qty: Number(i.qty ?? 0) })),
})

/**
 * Pedidos web por entregar en la sede de la caja (no entregados ni cancelados).
 * `q` busca por número de pedido o nombre del cliente. Sin dirección ni correo.
 */
export async function listPosPickups(db: Db, device: AuthedDevice, q = ''): Promise<PosPickupOrder[]> {
  let query = t(db).from('orders').select(PICKUP_COLS).eq('tenant_id', device.tenantId).eq('fulfillment_method', 'pickup').eq('pickup_location_id', device.locationId)
    .or(`channel.neq.pos,fulfillment_location_id.neq.${device.locationId}`).not('status', 'in', '(delivered,cancelled)').order('created_at', { ascending: false }).limit(50)
  const term = q.trim().replace(/[%,()]/g, ' ').slice(0, 60).trim()
  if (term) query = query.or(`order_number.ilike.%${term}%,customer_name.ilike.%${term}%`)
  const { data } = await query
  return ((data ?? []) as PickupRow[]).map(toPickup)
}

async function handlePickupDeliver(ctx: SyncCtx, ev: PosEvent<PickupDeliverPayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const p = ev.payload
  if (!Number.isInteger(p?.orderId)) reject('pedido inválido')
  if (!(await operatorById(ctx, p.operatorId))) reject('cajero desconocido')
  const { data } = await t(db).from('orders').select(PICKUP_COLS).eq('tenant_id', device.tenantId).eq('id', p.orderId).maybeSingle()
  const o = data as PickupRow | null
  // HU-503 · los pedidos a otra sede hechos en caja también se entregan aquí.
  if (!o || o.fulfillment_method !== 'pickup' || (o.channel === 'pos' && o.fulfillment_location_id === device.locationId)) reject('pedido no encontrado')
  if (o!.status === 'delivered') return { orderNumber: o!.order_number, duplicate: true }
  if (o!.status === 'cancelled') reject('el pedido está cancelado')
  if (o!.pickup_location_id !== device.locationId) reject('el pedido se retira en otra sede')
  const decimals = currencyDecimals(String(o!.currency ?? 'COP'))
  const patch: Record<string, unknown> = { status: 'delivered', updated_at: new Date().toISOString() }
  if (o!.payment_status !== 'approved') {
    const c = p.collected
    if (!c || !['cash', 'card_terminal', 'transfer'].includes(c.method) || c.amount + 1 / 10 ** decimals < Number(o!.total)) reject('falta cobrar el pedido')
    await recordCashIn(ctx, ev, p.sessionRef, roundMoney(Number(o!.total), decimals), c!.method, `Pedido web ${o!.order_number}`, p.operatorId)
    patch.payment_status = 'approved'
    patch.payment_method = 'manual'
  }
  const { error } = await patchTenantOrder(db, device.tenantId, o!.id, patch)
  if (error) throw new Error(error.message)
  // Pagado en la caja: el inventario sale ahora (idempotente si ya había salido).
  if (patch.payment_status) await applyStockForOrder(o!.order_number).catch(() => undefined)
  await logAudit(db, { tenantId: device.tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'order.picked_up', entity: 'order', entityId: o!.order_number, summary: `Pedido ${o!.order_number} entregado en caja ${device.prefix}`, metadata: { collected: !!patch.payment_status } }).catch(() => undefined)
  // Aviso al cliente (plantilla «Pedido retirado»); nunca bloquea la entrega.
  await notifyOrderEmail(db, device.tenantId, o!, 'order.picked_up').catch(() => undefined)
  return { orderNumber: o!.order_number, collected: !!patch.payment_status }
}

async function notifyOrderEmail(db: Db, tenantId: string, o: Pick<PickupRow, 'customer_email' | 'customer_name' | 'order_number' | 'locale'>, type: string): Promise<void> {
  if (!o.customer_email || o.customer_email.endsWith('.invalid')) return
  const ec = await resolveEmailConfig(db, tenantId)
  if (!ec) return
  const r = await sendTemplatedEmail(db, { tenantId, type, to: o.customer_email, locale: o.locale ?? undefined, vars: { customer_name: o.customer_name, order_number: o.order_number } },
    { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials })
  await recordEmail(db, { tenantId, to: o.customer_email, type, provider: ec.provider, status: r.status === 'sent' ? 'sent' : 'suppressed', entity: o.order_number }).catch(() => undefined)
}

// ── HU-507 · recibo digital por correo ──────────────────────────────────────

export type ReceiptEmailResult = { ok: true } | { ok: false; reason: 'invalid' | 'no_email' | 'suppressed' | 'error' }

/** Envía el recibo de la caja (texto ya formateado) con la plantilla «Recibo de compra». */
export async function posSendReceiptEmail(db: Db, device: AuthedDevice, input: { to: string; ticket: string; customerName?: string | null; receipt: string[]; locale?: string | null }): Promise<ReceiptEmailResult> {
  const to = input.to.trim().toLowerCase()
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(to) || !/^[A-Z0-9]{1,6}-\d{1,9}$/.test(input.ticket)) return { ok: false, reason: 'invalid' }
  const receipt = input.receipt.slice(0, 120).map((l) => String(l).slice(0, 64)).join('\n')
  const ec = await resolveEmailConfig(db, device.tenantId)
  if (!ec) return { ok: false, reason: 'no_email' }
  try {
    const r = await sendTemplatedEmail(db, { tenantId: device.tenantId, type: 'pos.receipt', to, locale: input.locale ?? undefined, vars: { customer_name: input.customerName?.trim() || '', ticket: input.ticket, receipt } },
      { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName, emailProvider: ec.provider, credentials: ec.credentials })
    await recordEmail(db, { tenantId: device.tenantId, to, type: 'pos.receipt', provider: ec.provider, status: r.status === 'sent' ? 'sent' : 'suppressed', entity: input.ticket }).catch(() => undefined)
    return r.status === 'sent' ? { ok: true } : { ok: false, reason: 'suppressed' }
  } catch (e) {
    await recordEmail(db, { tenantId: device.tenantId, to, type: 'pos.receipt', provider: ec.provider, status: 'failed', entity: input.ticket, error: e instanceof Error ? e.message : String(e) }).catch(() => undefined)
    return { ok: false, reason: 'error' }
  }
}

// ── HU-504 · historial del cliente en la caja ───────────────────────────────

/** Últimas compras del cliente (web y caja), productos más comprados, puntos y saldo. */
export async function posCustomerHistory(db: Db, device: AuthedDevice, customerRef: string): Promise<PosCustomerHistory | null> {
  const ctx = { db, device } as unknown as SyncCtx
  const c = await resolveCustomerId(ctx, customerRef)
  if (!c) return null
  const { data } = await t(db).from('orders').select('order_number, channel, created_at, total, items, status, payment_status')
    .eq('tenant_id', device.tenantId).eq('customer_id', c.id).neq('status', 'cancelled').eq('payment_status', 'approved').order('created_at', { ascending: false }).limit(20)
  const orders = ((data ?? []) as Array<{ order_number: string; channel: string | null; created_at: string; total: number; items: Array<{ product_name?: string; variant_label?: string; qty?: number }> | null }>).map((o) => ({
    orderNumber: o.order_number, channel: o.channel ?? 'web', createdAt: o.created_at, total: Number(o.total),
    items: (o.items ?? []).map((i) => ({ name: String(i.product_name ?? ''), label: i.variant_label || null, qty: Number(i.qty ?? 0) })),
  }))
  const prog = await getLoyaltyProgram(db, device.tenantId).catch(() => null)
  const [points, storeCredit] = await Promise.all([
    prog?.enabled ? getLoyaltyBalance(db, device.tenantId, c.id).catch(() => null) : Promise.resolve(null),
    getStoreCreditBalance(c.id, db).catch(() => 0),
  ])
  return { orders: orders.slice(0, 10), ...summarizeCustomerOrders(orders), points, storeCredit: Math.max(0, Number(storeCredit)) }
}

async function handleLayaway(ctx: SyncCtx, ev: PosEvent<LayawayPayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const p = ev.payload
  if (!ctx.credit) reject('el plan no incluye apartados')
  if (!Array.isArray(p.lines) || !p.lines.length) reject('apartado sin productos')
  if (!(p.advance >= 0)) reject('anticipo inválido')
  if (!(await sessionByRef(ctx, p.sessionRef))) reject('sesión de caja desconocida')
  const customer = await resolveCustomerId(ctx, p.customerId)
  if (!customer) reject('el apartado requiere un cliente')
  // Variantes enlazadas a inventario se reservan; las demás quedan como línea libre.
  const { data: vrows } = await t(db).from('product_variants').select('id, stock_item_id').in('id', [...new Set(p.lines.map((l) => l.variantId))])
  const itemOf = new Map(((vrows ?? []) as Array<{ id: number; stock_item_id: number | null }>).map((v) => [v.id, v.stock_item_id]))
  // HU-496 · sin inventario por sede: se reserva sobre el stock de la variante; si no alcanza, no se aparta.
  const free = p.lines.filter((l) => !itemOf.get(l.variantId))
  if (free.length) {
    const rows: VariantStockRow[] = await getStockForVariants(free.map((l) => l.variantId)).catch(() => [])
    const stock = new Map(rows.map((v) => [v.variant_id, v] as const))
    const need = new Map<number, number>()
    for (const l of free) need.set(l.variantId, (need.get(l.variantId) ?? 0) + l.qty)
    for (const [vid, q] of need) { const v = stock.get(vid); if (v && !v.allow_backorder && v.stock < q) reject(`sin existencias para apartar (${free.find((l) => l.variantId === vid)?.name ?? vid})`) }
  }
  let doc
  try {
    doc = await createReceivableDocument(db, device.tenantId, {
      party_id: customer!.id, modality: 'layaway', client_ref: ev.eventId, location_id: device.locationId, created_by: ctx.actor, allow_over_limit: true,
      lines: p.lines.map((l) => {
        const sid = itemOf.get(l.variantId) ?? null
        return { kind: sid ? 'item' as const : 'free' as const, stock_item_id: sid, variant_id: l.variantId, description: l.name.slice(0, 200), qty: l.qty, unit_price: l.unitPrice }
      }),
      advance: p.advance > 0 ? { amount: p.advance, method: receivableMethod(p.method), reference: `Caja ${device.prefix}` } : null,
      notes: `Apartado en caja ${device.prefix}${p.note ? ` · ${p.note}` : ''}`.slice(0, 300),
    }, new Date(ev.occurredAt))
  } catch (e) { reject((e as Error).message) }
  if (p.advance > 0) await recordCashIn(ctx, ev, p.sessionRef, p.advance, p.method, `Anticipo apartado ${doc!.number}`, p.operatorId)
  return { document: doc!.number, expiresAt: doc!.reservation_expires_at }
}

async function handleReturn(ctx: SyncCtx, ev: PosEvent<ReturnPayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const tenantId = device.tenantId
  const p = ev.payload
  const supervisor = await operatorById(ctx, p.supervisorId)
  if (supervisor?.role !== 'supervisor') reject('la devolución requiere autorización de un supervisor')
  if (!(p.amount > 0)) reject('monto inválido')
  if (!p.reason || p.reason.trim().length < 3) reject('falta el motivo')
  let q = t(db).from('orders').select('id, order_number, total, items, customer_id, refunded_amount').eq('tenant_id', tenantId)
  q = p.saleRef ? q.eq('client_ref', p.saleRef) : q.eq('pos_ticket', p.ticket ?? '')
  const { data: order } = await q.maybeSingle()
  if (!order) reject('venta no encontrada')
  const o = order as { id: number; order_number: string; total: number; items: Array<{ variant_id: number; qty: number }>; customer_id: string | null; refunded_amount: number }
  const session = await sessionByRef(ctx, p.sessionRef)
  if (!session) reject('sesión de caja desconocida')

  const note = `POS ${device.prefix} · evento ${ev.eventId}`
  const { data: prevRet } = await t(db).from('order_returns').select('id').eq('tenant_id', tenantId).eq('order_id', o.id).eq('note', note).maybeSingle()
  const ret = prevRet ? { ok: true, id: (prevRet as { id: number }).id, existed: true } : { ...(await createReturn(db, { order_id: o.id, order_number: o.order_number, reason: p.reason.slice(0, 200), note }, tenantId)), existed: false }
  // Reposición: la total repone todo el pedido (idempotente); la parcial, solo las unidades devueltas (HU-480).
  const full = !p.lines?.length || (o.items ?? []).every((it) => (p.lines ?? []).some((l) => l.variantId === it.variant_id && l.qty >= it.qty))
  if (ret.ok && ret.id && !ret.existed) {
    if (full) await restoreStockForOrder(o.order_number).catch(() => undefined)
    else await restoreStockForLines(o.order_number, (p.lines ?? []).map((l) => ({ variant_id: l.variantId, qty: Math.min(l.qty, (o.items ?? []).find((it) => it.variant_id === l.variantId)?.qty ?? 0) })), ev.eventId).catch(() => undefined)
    await setReturnStatus(db, ret.id, 'approved', { restocked: true })
    await returnSerials(db, tenantId, o.id, full ? null : (p.lines ?? []), device.locationId).catch(() => undefined)
  }
  const method = p.method === 'store_credit' ? 'store_credit' : 'manual'
  const reg = await registerRefund(db, { tenantId, orderId: o.id, amount: p.amount, method, idempotencyKey: `pos-${ev.eventId}`, returnId: ret.id ?? null, reason: p.reason, note: `POS ${device.prefix}`, actor: ctx.actor })
  if ('reason' in reg) reject(reg.reason === 'amount' ? 'el monto supera lo disponible para devolver' : reg.reason === 'no_customer' ? 'la venta no tiene cliente para saldo a favor' : 'no se pudo registrar el reembolso')
  if ('id' in reg && method === 'manual' && reg.status === 'pending') await completeRefund(db, { tenantId, refundId: reg.id, status: 'succeeded', provider: p.method === 'cash' ? 'pos_efectivo' : 'pos_datafono' })
  if (p.method === 'cash') {
    await t(db).from('cash_movements').insert({ tenant_id: tenantId, session_id: session!.id, client_ref: ev.eventId, kind: 'out', amount: p.amount, reason: `Devolución ${o.order_number}`, operator_id: p.operatorId, created_at: ev.occurredAt })
  }
  // HU-500 · reverso proporcional de los puntos ganados (el total lo hace el trigger al quedar reembolsado).
  if (o.customer_id) await reversePosPoints(db, tenantId, o, p.amount, ev.eventId).catch(() => undefined)
  return { orderNumber: o.order_number, returnId: ret.id ?? null, restocked: full }
}

// ── HU-502 · devolver en tienda compras en línea ────────────────────────────

const WEB_RETURN_COLS = 'id, order_number, customer_name, customer_id, total, shipping_cost, refunded_amount, currency, fx_rate, payment_status, payment_method, payment_id, status, channel, created_at, items'
type WebReturnRow = { id: number; order_number: string; customer_name: string; customer_id: string | null; total: number; shipping_cost: number | null; refunded_amount: number | null; currency: string | null; fx_rate: number | null; payment_status: string; payment_method: string | null; payment_id: string | null; status: string; channel: string; created_at: string; items: Array<{ variant_id: number; product_name?: string; variant_label?: string; qty: number; price: number }> | null }

/** Pasarela del pedido si es la activa de la tienda y reembolsa por API. */
async function webOrderGateway(db: Db, tenantId: string, paymentMethod: string | null): Promise<PaymentGateway | null> {
  if (!paymentMethod || paymentMethod === 'manual') return null
  const active = await resolveActivePayment(db, tenantId).catch(() => null)
  if (!active || active.provider !== paymentMethod) return null
  try { const g = gatewayFromInstance(active.provider, active.credentials, active.settings); return g.refund ? g : null } catch { return null }
}

async function loadWebReturn(db: Db, tenantId: string, by: { id?: number; orderNumber?: string }): Promise<{ row: WebReturnRow; view: PosWebReturnOrder; gateway: PaymentGateway | null } | null> {
  let q = t(db).from('orders').select(WEB_RETURN_COLS).eq('tenant_id', tenantId)
  q = by.id ? q.eq('id', by.id) : q.eq('order_number', (by.orderNumber ?? '').trim().toUpperCase())
  const { data } = await q.maybeSingle()
  const row = data as WebReturnRow | null
  if (!row || row.channel === 'pos') return null
  const gateway = await webOrderGateway(db, tenantId, row.payment_method)
  const refunded = Number(row.refunded_amount ?? 0)
  const view: PosWebReturnOrder = {
    id: row.id, orderNumber: row.order_number, customerName: row.customer_name, total: Number(row.total), shipping: Number(row.shipping_cost ?? 0), refunded,
    createdAt: row.created_at, status: row.status, hasCustomer: !!row.customer_id,
    methods: webReturnMethods({ gatewayRefund: !!gateway, customerId: row.customer_id, fxRate: row.fx_rate }),
    blocked: webReturnBlocked({ channel: row.channel, paymentStatus: row.payment_status, status: row.status, total: Number(row.total), refunded }),
    lines: (row.items ?? []).filter((i) => i.variant_id && i.qty > 0).map((i) => ({ variantId: i.variant_id, name: [i.product_name, i.variant_label].filter(Boolean).join(' · '), qty: Number(i.qty), price: Number(i.price) })),
  }
  return { row, view, gateway }
}

/** HU-502 · busca un pedido web por número para devolverlo en la caja (en línea; sin dirección ni correo). */
export async function findWebOrderForReturn(db: Db, device: AuthedDevice, orderNumber: string): Promise<PosWebReturnOrder | null> {
  const r = await loadWebReturn(db, device.tenantId, { orderNumber })
  return r?.view ?? null
}

/**
 * HU-502 · devolución en tienda de una compra en línea. Supervisor obligatorio;
 * el servidor recalcula el valor (sin envío), reingresa las unidades a la sede de
 * la caja y reembolsa por la pasarela, saldo a favor o efectivo (si no hay
 * reembolso por pasarela). Idempotente por eventId.
 */
async function handleWebReturn(ctx: SyncCtx, ev: PosEvent<WebReturnPayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const tenantId = device.tenantId
  const p = ev.payload
  const supervisor = await operatorById(ctx, p?.supervisorId)
  if (supervisor?.role !== 'supervisor') reject('la devolución requiere autorización de un supervisor')
  if (!p.reason || p.reason.trim().length < 3) reject('falta el motivo')
  if (!Array.isArray(p.lines) || !p.lines.some((l) => l.qty > 0)) reject('elige las unidades devueltas')
  const session = await sessionByRef(ctx, p.sessionRef)
  if (!session) reject('sesión de caja desconocida')
  const found = await loadWebReturn(db, tenantId, { id: p.orderId })
  if (!found) reject('pedido no encontrado')
  const { row, view, gateway } = found!

  const note = `POS ${device.prefix} · evento ${ev.eventId}`
  // Reintento tras un fallo parcial: la devolución ya existe → no repone de nuevo; el reembolso es idempotente por clave.
  const { data: prevRet } = await t(db).from('order_returns').select('id').eq('tenant_id', tenantId).eq('order_id', row.id).eq('note', note).maybeSingle()
  let returnId = (prevRet as { id: number } | null)?.id ?? null
  let amount = p.amount
  if (!returnId) {
    if (view.blocked) reject(view.blocked)
    if (!view.methods.includes(p.method)) reject('ese medio de reembolso no está disponible para este pedido')
    const decimals = currencyDecimals(String(row.currency ?? 'COP'))
    amount = webReturnCredit({ lines: view.lines, total: view.total, shipping: view.shipping, refunded: view.refunded }, p.lines, decimals)
    if (!(amount > 0)) reject('no queda saldo por devolver')
    if (Math.abs(amount - p.amount) > 1 / 10 ** decimals) reject(`el valor de la devolución no coincide (servidor: ${amount})`)
    const ret = await createReturn(db, { order_id: row.id, order_number: row.order_number, reason: `En tienda · ${p.reason}`.slice(0, 200), note }, tenantId)
    if (!ret.ok || !ret.id) throw new Error('no se pudo registrar la devolución')
    returnId = ret.id
    const lines = p.lines.map((l) => ({ variant_id: l.variantId, qty: Math.min(Math.max(0, l.qty), view.lines.find((x) => x.variantId === l.variantId)?.qty ?? 0) })).filter((l) => l.qty > 0)
    await restoreStockForLines(row.order_number, lines, ev.eventId, { locationId: device.locationId, reason: `Devolución en tienda (caja ${device.prefix})` }).catch(() => undefined)
    await setReturnStatus(db, returnId, 'approved', { restocked: true })
    await returnSerials(db, tenantId, row.id, p.lines, device.locationId).catch(() => undefined)
  }

  const method = p.method === 'original' ? 'gateway' : p.method === 'store_credit' ? 'store_credit' : 'manual'
  const reg = await registerRefund(db, { tenantId, orderId: row.id, amount, method, idempotencyKey: `pos-${ev.eventId}`, returnId, reason: p.reason, note: `Devolución en tienda · POS ${device.prefix}`, actor: ctx.actor })
  if ('reason' in reg) reject(reg.reason === 'amount' ? 'el monto supera lo disponible para devolver' : reg.reason === 'no_customer' ? 'el pedido no tiene cliente para saldo a favor' : 'no se pudo registrar el reembolso')
  let refundStatus: string = 'id' in reg ? reg.status : 'pending'
  if ('id' in reg && method === 'manual' && reg.status === 'pending') { await completeRefund(db, { tenantId, refundId: reg.id, status: 'succeeded', provider: 'pos_efectivo' }); refundStatus = 'succeeded' }
  if ('id' in reg && method === 'gateway' && !reg.duplicate && gateway && row.payment_id) {
    const refund = await getOrderRefund(db, tenantId, reg.id)
    if (refund) refundStatus = (await executeGatewayRefund(db, tenantId, refund, row.payment_id, gateway).catch(() => ({ status: 'pending' }))).status
  }
  if (p.method === 'cash') {
    const { error } = await t(db).from('cash_movements').insert({ tenant_id: tenantId, session_id: session!.id, client_ref: ev.eventId, kind: 'out', amount, reason: `Devolución pedido web ${row.order_number}`, operator_id: p.operatorId, created_at: ev.occurredAt })
    if (error && !String(error.message ?? '').includes('duplicate')) throw new Error(error.message)
  }
  if (row.customer_id) await reversePosPoints(db, tenantId, { id: row.id, order_number: row.order_number, total: Number(row.total), customer_id: row.customer_id }, amount, ev.eventId).catch(() => undefined)
  await logAudit(db, { tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'order.returned_in_store', entity: 'order', entityId: row.order_number, summary: `Devolución en tienda de ${row.order_number} por ${amount} (${p.method}) en caja ${device.prefix}`, metadata: { amount, method: p.method, refundStatus, supervisorId: p.supervisorId, locationId: device.locationId } }).catch(() => undefined)
  return { orderNumber: row.order_number, returnId, amount, refundStatus }
}

// ── HU-508 · recepción de mercancía y conteos desde la caja ─────────────────

/** Ítem de inventario terminado (1:1) de cada variante; las de receta «al vender» y las no enlazadas quedan fuera. */
async function finishedItemsOf(db: Db, variantIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>()
  for (const c of await resolveVariantConsumptions(db, variantIds)) if (c.finished_stock_item_id != null && !c.components?.length) out.set(c.variant_id, c.finished_stock_item_id)
  return out
}

/** HU-508 · lo que el sistema espera en la sede de la caja (null = sin inventario por sede). */
export async function posExpectedStock(db: Db, device: AuthedDevice, variantIds: number[]): Promise<PosExpectedStock[]> {
  const ids = [...new Set(variantIds.filter((v) => Number.isInteger(v) && v > 0))].slice(0, MAX_STOCK_LINES)
  if (!ids.length) return []
  const items = await finishedItemsOf(db, ids)
  const sids = [...new Set(items.values())]
  const { data } = sids.length ? await t(db).from('stock_item_available').select('stock_item_id, location_id, available').in('stock_item_id', sids).eq('location_id', device.locationId) : { data: [] }
  const avail = new Map<number, number>()
  for (const r of (data ?? []) as Array<{ stock_item_id: number; available: number | string | null }>) avail.set(r.stock_item_id, (avail.get(r.stock_item_id) ?? 0) + Number(r.available ?? 0))
  return ids.map((variantId) => { const sid = items.get(variantId); return { variantId, expected: sid == null ? null : (avail.get(sid) ?? 0) } })
}

async function requireSupervisor(ctx: SyncCtx, operatorId: number, supervisorId: number, what: string): Promise<{ id: number; name: string }> {
  if (!(await operatorById(ctx, operatorId))) reject('cajero desconocido')
  const sup = await operatorById(ctx, supervisorId)
  if (sup?.role !== 'supervisor') reject(`${what} requiere autorización de un supervisor`)
  return sup!
}

/**
 * HU-508 · llegada de mercancía a la sede de la caja. Variantes con inventario
 * por sede → entrada `purchase` al libro en esta sede (idempotente por evento e
 * ítem); sin enlace al libro → suma al stock general de la variante; las de
 * receta «al vender» no se reciben como terminado.
 */
async function handleStockReceive(ctx: SyncCtx, ev: PosEvent<StockReceivePayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const p = ev.payload
  const bad = validateStockLines(p?.lines, 'qty')
  if (bad) reject(bad)
  const sup = await requireSupervisor(ctx, p.operatorId, p.supervisorId, 'la recepción')
  const lines = mergeScanLines(p.lines, 'qty')
  const reference = typeof p.reference === 'string' ? p.reference.trim().slice(0, 80) : ''
  const items = await finishedItemsOf(db, lines.map((l) => l.variantId))
  const linked = await resolveVariantConsumptions(db, lines.map((l) => l.variantId))
  const recipe = new Set(linked.filter((c) => c.components?.length).map((c) => c.variant_id))
  const { data: known } = await t(db).from('product_variants').select('id').in('id', lines.map((l) => l.variantId))
  const exists = new Set(((known ?? []) as Array<{ id: number }>).map((r) => r.id))
  let ledger = 0, legacy = 0
  const skipped: number[] = []
  for (const l of lines) {
    if (!exists.has(l.variantId) || recipe.has(l.variantId)) { skipped.push(l.variantId); continue }
    const sid = items.get(l.variantId)
    if (sid != null) {
      const r = await appendMovement(db, {
        tenant_id: device.tenantId, stock_item_id: sid, location_id: device.locationId, movement_type: 'purchase', qty: l.qty, uom_factor: 1,
        reason: `Recepción en caja ${device.prefix}${reference ? ` · ${reference}` : ''}`.slice(0, 200), ref_type: 'pos_receipt', ref_id: ev.eventId, op_key: `pos-receive:${ev.eventId}:${sid}`,
      })
      if (r.status === 'applied') ledger += 1
    } else {
      await t(db).rpc('restore_variant_stock', { p_variant_id: l.variantId, p_qty: legacyUnits(l.qty) })
      legacy += 1
    }
  }
  // HU-511 · lote/vencimiento y seriales de lo recibido (sumados por variante en el orden de llegada).
  const traced = await recordReceiveTraces(db, device.tenantId, p.lines.filter((l) => l.trace && exists.has(l.variantId)), device.locationId).catch(() => 0)
  const units = lines.filter((l) => !skipped.includes(l.variantId)).reduce((n, l) => n + l.qty, 0)
  await logAudit(db, { tenantId: device.tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'pos.stock_receive', entity: 'location', entityId: device.locationId, summary: `Recepción de ${units} unidad(es) en caja ${device.prefix}${reference ? ` (${reference})` : ''}`, metadata: { eventId: ev.eventId, reference, ledger, legacy, skipped, supervisor: sup.name, operatorId: p.operatorId } }).catch(() => undefined)
  return { units, ledger, legacy, skipped, traced }
}

/**
 * HU-508 · conteo cíclico en la sede de la caja: compara lo contado con lo que
 * el libro espera EN ESE MOMENTO y anexa un ajuste por la diferencia
 * (idempotente por evento e ítem). Las variantes sin inventario por sede se
 * informan y no se ajustan.
 */
async function handleStockCount(ctx: SyncCtx, ev: PosEvent<StockCountPayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const p = ev.payload
  const bad = validateStockLines(p?.lines, 'counted')
  if (bad) reject(bad)
  const sup = await requireSupervisor(ctx, p.operatorId, p.supervisorId, 'el conteo')
  const lines = mergeScanLines(p.lines, 'counted')
  const expected = await posExpectedStock(db, device, lines.map((l) => l.variantId))
  const adj = countAdjustments(lines, expected)
  const items = await finishedItemsOf(db, lines.map((l) => l.variantId))
  const note = typeof p.note === 'string' ? p.note.trim().slice(0, 120) : ''
  let adjusted = 0
  for (const a of adj) {
    const sid = items.get(a.variantId)
    if (a.skipped || !a.diff || sid == null) continue
    const r = await appendMovement(db, {
      tenant_id: device.tenantId, stock_item_id: sid, location_id: device.locationId, movement_type: 'adjustment', direction: a.diff > 0 ? 'in' : 'out', qty: Math.abs(a.diff), uom_factor: 1,
      reason: `Conteo cíclico en caja ${device.prefix} (esperado ${a.expected}, contado ${a.counted})${note ? ` · ${note}` : ''}`.slice(0, 200), ref_type: 'pos_count', ref_id: ev.eventId, op_key: `pos-count:${ev.eventId}:${sid}`,
    }, { allowNegative: true })
    if (r.status === 'applied') adjusted += 1
  }
  const diffs = adj.filter((a) => !a.skipped && a.diff !== 0)
  await logAudit(db, { tenantId: device.tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'pos.stock_count', entity: 'location', entityId: device.locationId, summary: `Conteo de ${adj.length} producto(s) en caja ${device.prefix}: ${diffs.length} con diferencia`, metadata: { eventId: ev.eventId, note, adjustments: diffs, skipped: adj.filter((a) => a.skipped).map((a) => a.variantId), supervisor: sup.name, operatorId: p.operatorId } }).catch(() => undefined)
  return { counted: adj.length, adjusted, differences: diffs.map((d) => ({ variantId: d.variantId, expected: d.expected, counted: d.counted, diff: d.diff })), skipped: adj.filter((a) => a.skipped).map((a) => a.variantId) }
}

/** HU-500 · reverso parcial de puntos por devolución (idempotente por evento). */
async function reversePosPoints(db: Db, tenantId: string, o: { id: number; order_number: string; total: number; customer_id: string | null }, amount: number, eventId: string): Promise<void> {
  const { data: rows } = await t(db).from('loyalty_ledger').select('delta, reason, note').eq('tenant_id', tenantId).eq('order_id', o.id)
  const ledger = (rows ?? []) as Array<{ delta: number; reason: string; note: string | null }>
  const earned = ledger.find((r) => r.reason === 'earn')?.delta ?? 0
  if (earned <= 0 || ledger.some((r) => r.reason === 'reversal')) return
  const note = `Devolución POS ${eventId}`
  if (ledger.some((r) => r.note === note)) return
  const already = -ledger.filter((r) => r.reason === 'adjust' && r.delta < 0).reduce((n, r) => n + r.delta, 0)
  // Si la devolución completa el pedido, el trigger revierte el resto al quedar reembolsado.
  const pts = Math.min(earned - already, Math.floor((earned * Math.min(amount, Number(o.total))) / Math.max(1, Number(o.total))))
  if (pts <= 0) return
  const { data: fresh } = await t(db).from('orders').select('payment_status').eq('id', o.id).maybeSingle()
  if ((fresh as { payment_status?: string } | null)?.payment_status === 'refunded') return
  await recordLoyaltyEntry(db, { tenantId, customerId: o.customer_id, delta: -pts, reason: 'adjust', orderId: o.id, note }).catch(() => undefined)
}

/**
 * HU-480 · Cambio: venta nueva (pagada en parte con el crédito) + devolución de
 * las unidades sobre el tiquete original + reembolsos que registran el crédito
 * aplicado y el saldo a favor. Idempotente por eventId.
 */
async function handleExchange(ctx: SyncCtx, ev: PosEvent<ExchangePayload>): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const tenantId = device.tenantId
  const p = ev.payload
  if (!p?.sale || !Array.isArray(p.returnLines) || !p.returnLines.some((l) => l.qty > 0)) reject('cambio sin unidades devueltas')
  if (!p.reason || p.reason.trim().length < 3) reject('falta el motivo')
  const market = defaultMarket(await listMarkets(db, tenantId).catch(() => []))
  const decimals = currencyDecimals((market.currency || 'COP').toUpperCase())
  let q = t(db).from('orders').select('id, order_number, total, tip_amount, items, refunded_amount').eq('tenant_id', tenantId)
  q = p.originalRef ? q.eq('client_ref', p.originalRef) : q.eq('pos_ticket', p.originalTicket ?? '')
  const { data: orig } = await q.maybeSingle()
  if (!orig) reject('venta original no encontrada')
  const o = orig as { id: number; order_number: string; total: number; tip_amount: number | null; items: Array<{ variant_id: number; qty: number; price: number }>; refunded_amount: number | null }

  // Si ya se aplicó (reintento), el crédito ya consumido no debe volver a contar.
  const { data: done } = await t(db).from('orders').select('id').eq('tenant_id', tenantId).eq('client_ref', ev.eventId).maybeSingle()
  const credit = exchangeCredit({ lines: (o.items ?? []).map((i) => ({ variantId: i.variant_id, qty: i.qty, price: Number(i.price) })), total: Number(o.total), tip: Number(o.tip_amount ?? 0), refunded: done ? 0 : Number(o.refunded_amount ?? 0) }, p.returnLines, decimals)
  const applied = roundMoney(p.sale.tenders.filter((x) => x.method === 'exchange_credit').reduce((n, x) => n + x.amount, 0), decimals)
  const leftover = roundMoney(Math.max(0, p.leftover ?? 0), decimals)
  const tol = 1 / 10 ** decimals
  if (!(credit > 0)) reject('no queda saldo por devolver en el tiquete original')
  if (applied + leftover > credit + tol) reject('el crédito supera el valor de lo devuelto')
  if (leftover > 0 && p.leftoverMethod !== 'store_credit') {
    const sup = await operatorById(ctx, p.sale.supervisorId)
    if (sup?.role !== 'supervisor') reject('devolver dinero en un cambio requiere supervisor')
  }

  // 1) Venta nueva (idempotente por client_ref).
  const sale = await handleSale(ctx, { ...ev, type: 'sale', payload: p.sale }, { exchangeOf: o.id })

  // 2) Devolución sobre el original + reposición de las unidades (una sola vez).
  const note = `POS ${device.prefix} · cambio ${ev.eventId}`
  const { data: prevRet } = await t(db).from('order_returns').select('id').eq('tenant_id', tenantId).eq('order_id', o.id).eq('note', note).maybeSingle()
  let returnId = (prevRet as { id: number } | null)?.id ?? null
  if (!returnId) {
    const ret = await createReturn(db, { order_id: o.id, order_number: o.order_number, reason: `Cambio: ${p.reason}`.slice(0, 200), note }, tenantId)
    returnId = ret.id ?? null
    if (returnId) {
      const lines = p.returnLines.map((l) => ({ variant_id: l.variantId, qty: Math.min(l.qty, (o.items ?? []).find((it) => it.variant_id === l.variantId)?.qty ?? 0) }))
      await restoreStockForLines(o.order_number, lines, ev.eventId).catch(() => undefined)
      await setReturnStatus(db, returnId, 'approved', { restocked: true })
    }
  }

  // 3) Reembolsos: el crédito usado en la venta nueva y el saldo que sobra.
  const refund = async (amount: number, method: 'manual' | 'store_credit', key: string, provider: string) => {
    if (!(amount > 0)) return
    const reg = await registerRefund(db, { tenantId, orderId: o.id, amount, method, idempotencyKey: key, returnId, reason: `Cambio · ${p.reason}`.slice(0, 200), note: `POS ${device.prefix}`, actor: ctx.actor })
    if ('reason' in reg) reject(reg.reason === 'amount' ? 'el crédito supera lo disponible para devolver' : reg.reason === 'no_customer' ? 'el saldo a favor requiere un cliente en la venta original' : 'no se pudo registrar el reembolso del cambio')
    if ('id' in reg && method === 'manual' && reg.status === 'pending') await completeRefund(db, { tenantId, refundId: reg.id, status: 'succeeded', provider })
  }
  await refund(applied, 'manual', `pos-x-${ev.eventId}`, 'pos_cambio')
  if (leftover > 0) {
    const m = p.leftoverMethod ?? 'cash'
    await refund(leftover, m === 'store_credit' ? 'store_credit' : 'manual', `pos-x-${ev.eventId}-saldo`, m === 'cash' ? 'pos_efectivo' : 'pos_datafono')
    if (m === 'cash') {
      const session = await sessionByRef(ctx, p.sale.sessionRef)
      if (session) {
        const { data: mv } = await t(db).from('cash_movements').select('id').eq('tenant_id', tenantId).eq('client_ref', ev.eventId).maybeSingle()
        if (!mv) await t(db).from('cash_movements').insert({ tenant_id: tenantId, session_id: session.id, client_ref: ev.eventId, kind: 'out', amount: leftover, reason: `Cambio ${o.order_number}`, operator_id: p.sale.operatorId, created_at: ev.occurredAt })
      }
    }
  }
  return { ...sale, originalOrder: o.order_number, credit, applied, leftover, returnId }
}

async function sessionSummary(ctx: SyncCtx, sessionId: number, openingFloat: number, decimals: number) {
  const { db, device } = ctx
  const { data: orders } = await t(db).from('orders').select('id').eq('tenant_id', device.tenantId).eq('cash_session_id', sessionId)
  const ids = ((orders ?? []) as Array<{ id: number }>).map((o) => o.id)
  const { data: tenders } = ids.length ? await t(db).from('pos_tenders').select('method, amount, change').eq('tenant_id', device.tenantId).in('order_id', ids) : { data: [] }
  const { data: moves } = await t(db).from('cash_movements').select('kind, amount, reason, method').eq('tenant_id', device.tenantId).eq('session_id', sessionId)
  const byMethod: Partial<Record<TenderMethod, number>> = {}
  let cashSales = 0, changeGiven = 0
  for (const x of (tenders ?? []) as Array<{ method: TenderMethod; amount: number; change: number }>) {
    if (NON_CASH_TENDERS.includes(x.method)) continue
    if (x.method === 'cash') { cashSales += Number(x.amount); changeGiven += Number(x.change) } else byMethod[x.method] = roundMoney((byMethod[x.method] ?? 0) + Number(x.amount), decimals)
  }
  let cashIn = 0, cashOut = 0
  for (const m of (moves ?? []) as Array<{ kind: 'in' | 'out'; amount: number; method?: TenderMethod | null }>) {
    // HU-457 · abonos/anticipos con datáfono o transferencia van al esperado de su medio.
    if (m.kind === 'in' && m.method && m.method !== 'cash') { byMethod[m.method] = roundMoney((byMethod[m.method] ?? 0) + Number(m.amount), decimals); continue }
    if (m.kind === 'in') cashIn += Number(m.amount); else cashOut += Number(m.amount)
  }
  return expectedByMethod({ openingFloat, cashSales, changeGiven, cashIn, cashOut, cashRefunds: 0, byMethod }, decimals)
}

async function handleEvent(ctx: SyncCtx, ev: PosEvent): Promise<Record<string, unknown>> {
  const { db, device } = ctx
  const tenantId = device.tenantId
  switch (ev.type) {
    case 'sale': return handleSale(ctx, ev as PosEvent<SalePayload>)
    case 'exchange': return handleExchange(ctx, ev as PosEvent<ExchangePayload>)
    case 'receivable_payment': return handleReceivablePayment(ctx, ev as PosEvent<ReceivablePaymentPayload>)
    case 'pickup_deliver': return handlePickupDeliver(ctx, ev as PosEvent<PickupDeliverPayload>)
    case 'layaway': return handleLayaway(ctx, ev as PosEvent<LayawayPayload>)
    case 'value_void': return handleValueVoid(ctx, ev as PosEvent<ValueVoidPayload>)
    case 'return': return handleReturn(ctx, ev as PosEvent<ReturnPayload>)
    case 'web_return': return handleWebReturn(ctx, ev as PosEvent<WebReturnPayload>)
    case 'stock_receive': return handleStockReceive(ctx, ev as PosEvent<StockReceivePayload>)
    case 'stock_count': return handleStockCount(ctx, ev as PosEvent<StockCountPayload>)
    case 'cash_open': {
      const p = ev.payload as CashOpenPayload
      if (!(await operatorById(ctx, p.operatorId))) reject('cajero desconocido')
      if (!(p.openingFloat >= 0)) reject('base inválida')
      const existing = await sessionByRef(ctx, p.sessionRef)
      if (existing) return { sessionId: existing.id }
      const { data, error } = await t(db).from('cash_sessions').insert({ tenant_id: tenantId, device_id: device.id, location_id: device.locationId, client_ref: p.sessionRef, opened_by: p.operatorId, opening_float: p.openingFloat, opened_at: ev.occurredAt }).select('id').single()
      if (error) throw new Error(error.message)
      return { sessionId: (data as { id: number }).id }
    }
    case 'cash_movement': {
      const p = ev.payload as CashMovementPayload
      const s = await sessionByRef(ctx, p.sessionRef)
      if (!s) reject('sesión de caja desconocida')
      if (!(p.amount > 0) || !p.reason?.trim()) reject('movimiento inválido')
      const { error } = await t(db).from('cash_movements').insert({ tenant_id: tenantId, session_id: s!.id, client_ref: ev.eventId, kind: p.kind === 'in' ? 'in' : 'out', amount: p.amount, reason: p.reason.slice(0, 200), operator_id: p.operatorId, created_at: ev.occurredAt })
      if (error && !String(error.message).includes('duplicate')) throw new Error(error.message)
      return { sessionId: s!.id }
    }
    case 'cash_close': {
      const p = ev.payload as CashClosePayload
      const s = await sessionByRef(ctx, p.sessionRef)
      if (!s) reject('sesión de caja desconocida')
      if (s!.status === 'closed') return { sessionId: s!.id }
      const markets = await listMarkets(db, tenantId).catch(() => [])
      const decimals = currencyDecimals(defaultMarket(markets).currency)
      const expected = await sessionSummary(ctx, s!.id, Number(s!.opening_float), decimals)
      const diff = cashDifference(expected, p.counted ?? {}, decimals)
      await t(db).from('cash_sessions').update({ status: 'closed', closed_at: ev.occurredAt, closed_by: p.operatorId, close_supervisor_id: p.supervisorId ?? null, expected, counted: p.counted ?? {}, difference: diff.total, note: p.note?.slice(0, 300) ?? null }).eq('id', s!.id)
      return { sessionId: s!.id, expected, difference: diff.total }
    }
    case 'customer_create': {
      const p = ev.payload as CustomerCreatePayload
      if (!p.consentAt) reject('falta la autorización de tratamiento de datos')
      const docNumber = String(p.documentNumber ?? '').replace(/[^\dA-Za-z]/g, '').slice(0, 20)
      if (docNumber.length < 3 || !p.name?.trim()) reject('datos del cliente incompletos')
      const email = p.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.email) ? p.email.trim().toLowerCase() : null
      let { data: found } = await t(db).from('customers').select('id').eq('tenant_id', tenantId).eq('document_number', docNumber).limit(1)
      if (!found?.length && email) ({ data: found } = await t(db).from('customers').select('id').eq('tenant_id', tenantId).eq('email', email).limit(1))
      const row = { name: p.name.trim().slice(0, 120), phone: p.phone?.slice(0, 30) ?? null, document_type: p.documentType?.slice(0, 10) ?? 'CC', document_number: docNumber, data_consent_at: p.consentAt, updated_at: new Date().toISOString() }
      if (found?.length) {
        const id = (found[0] as { id: string }).id
        await patchCustomerRow(db, id, row, tenantId)
        return { customerId: id, merged: true }
      }
      const { data, error } = await insertCustomerRow<{ id: string }>(db, { tenant_id: tenantId, email: email ?? `doc-${docNumber.toLowerCase()}@clientes.invalid`, ...row })
      if (error) throw new Error(error.message)
      return { customerId: (data as { id: string }).id }
    }
    case 'kitchen_ticket': {
      const p = ev.payload as KitchenTicketPayload
      if (!Array.isArray(p.items) || !p.items.length) reject('comanda vacía')
      const { error } = await t(db).from('pos_kitchen_tickets').insert({ tenant_id: tenantId, location_id: device.locationId, device_id: device.id, client_ref: ev.eventId, table_label: p.tableLabel?.slice(0, 20) ?? null, items: p.items.slice(0, 100), note: p.note?.slice(0, 300) ?? null, created_at: ev.occurredAt })
      if (error && !String(error.message).includes('duplicate')) throw new Error(error.message)
      return {}
    }
    case 'kitchen_status': {
      const p = ev.payload as KitchenStatusPayload
      if (!['preparing', 'ready', 'served'].includes(p.status)) reject('estado inválido')
      await t(db).from('pos_kitchen_tickets').update({ status: p.status, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('client_ref', p.ticketRef)
      return {}
    }
    case 'customer_lookup':
      return {}
    case 'drawer_open': {
      const p = ev.payload as { operatorId: number; supervisorId: number; reason: string }
      const sup = await operatorById(ctx, p.supervisorId)
      await logAudit(db, { tenantId, actorEmail: ctx.actor, actorRole: 'pos', action: 'pos.drawer_open', entity: 'pos_device', entityId: device.id, summary: `Cajón abierto sin venta (${p.reason?.slice(0, 80) ?? ''})`, metadata: { operatorId: p.operatorId, supervisor: sup?.name ?? null, authorized: sup?.role === 'supervisor' } })
      return {}
    }
    default:
      reject('tipo de evento desconocido')
  }
  return {}
}

/**
 * Aplica un lote de eventos en orden. Idempotente por `eventId`: un evento ya
 * aplicado devuelve `duplicate` con el resultado guardado. Un rechazo de negocio
 * se guarda (`rejected`, no se reintenta); una falla transitoria NO se guarda
 * (`error`, la caja lo reintenta).
 */
export async function processPosEvents(db: Db, device: AuthedDevice, events: PosEvent[], opts: { credit?: boolean } = {}): Promise<PosEventResult[]> {
  const ctx: SyncCtx = { db, device, actor: `pos:${device.prefix}`, credit: !!opts.credit }
  const out: PosEventResult[] = []
  for (const ev of events.slice(0, 200)) {
    if (!ev || typeof ev.eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(ev.eventId)) { out.push({ eventId: String(ev?.eventId ?? ''), status: 'rejected', reason: 'evento inválido' }); continue }
    const { data: prev } = await t(db).from('pos_sync_events').select('status, result').eq('tenant_id', device.tenantId).eq('event_id', ev.eventId).maybeSingle()
    if (prev) {
      const pr = prev as { status: string; result: Record<string, unknown> | null }
      out.push(pr.status === 'applied' ? { eventId: ev.eventId, status: 'duplicate', data: pr.result ?? {} } : { eventId: ev.eventId, status: 'rejected', reason: String(pr.result?.reason ?? 'rechazado') })
      continue
    }
    try {
      const data = await handleEvent(ctx, ev)
      await t(db).from('pos_sync_events').insert({ tenant_id: device.tenantId, device_id: device.id, event_id: ev.eventId, type: ev.type, status: 'applied', result: data, occurred_at: ev.occurredAt })
      out.push({ eventId: ev.eventId, status: 'applied', data })
    } catch (e) {
      if (e instanceof Reject) {
        await t(db).from('pos_sync_events').insert({ tenant_id: device.tenantId, device_id: device.id, event_id: ev.eventId, type: ev.type, status: 'rejected', result: { reason: e.message }, occurred_at: ev.occurredAt })
        out.push({ eventId: ev.eventId, status: 'rejected', reason: e.message })
      } else {
        out.push({ eventId: ev.eventId, status: 'error', reason: e instanceof Error ? e.message.slice(0, 200) : 'error' })
        // Orden: si un evento falla de forma transitoria, los siguientes esperan (pueden depender de él).
        break
      }
    }
  }
  return out
}

// ── Cocina (KDS, en línea) ───────────────────────────────────────────────────

export async function listKitchenTickets(db: Db, tenantId: string, locationId: number): Promise<Array<{ ref: string; table_label: string | null; items: unknown; note: string | null; status: string; created_at: string }>> {
  const since = new Date(Date.now() - 12 * 3600_000).toISOString()
  const { data } = await t(db).from('pos_kitchen_tickets').select('client_ref, table_label, items, note, status, created_at').eq('tenant_id', tenantId).eq('location_id', locationId).neq('status', 'served').gte('created_at', since).order('created_at')
  return ((data ?? []) as Array<{ client_ref: string; table_label: string | null; items: unknown; note: string | null; status: string; created_at: string }>).map(({ client_ref, ...r }) => ({ ref: client_ref, ...r }))
}

/** Venta para devolver desde otra caja (en línea). */
export async function findPosSale(db: Db, tenantId: string, ticket: string): Promise<{ ref: string; ticket: string; total: number; tip: number; refunded: number; lines: Array<{ variantId: number; name: string; qty: number; price: number }>; customerId: string | null } | null> {
  const { data } = await t(db).from('orders').select('client_ref, pos_ticket, total, tip_amount, refunded_amount, items, customer_id').eq('tenant_id', tenantId).eq('pos_ticket', ticket.trim().toUpperCase()).maybeSingle()
  if (!data) return null
  const o = data as { client_ref: string; pos_ticket: string; total: number; tip_amount: number | null; refunded_amount: number; items: Array<{ variant_id: number; product_name: string; qty: number; price: number }>; customer_id: string | null }
  return { ref: o.client_ref, ticket: o.pos_ticket, total: Number(o.total), tip: Number(o.tip_amount ?? 0), refunded: Number(o.refunded_amount ?? 0), customerId: o.customer_id, lines: (o.items ?? []).map((i) => ({ variantId: i.variant_id, name: i.product_name, qty: i.qty, price: Number(i.price) })) }
}

// ── Panel: sesiones, tablero y alertas (HU-426) ──────────────────────────────

export async function listCashSessions(db: Db, tenantId: string, limit = 50): Promise<Array<{ id: number; device_id: number; opened_at: string; closed_at: string | null; opening_float: number; expected: Record<string, number> | null; counted: Record<string, number> | null; difference: number | null; status: string; note: string | null }>> {
  const { data } = await t(db).from('cash_sessions').select('id, device_id, opened_at, closed_at, opening_float, expected, counted, difference, status, note').eq('tenant_id', tenantId).order('opened_at', { ascending: false }).limit(limit)
  return (data ?? []) as never
}

export interface PosDashboard {
  sales: number
  tickets: number
  avgTicket: number
  byDevice: Array<{ deviceId: number; name: string; sales: number; tickets: number }>
  byOperator: Array<{ operatorId: number; name: string; sales: number; tickets: number }>
  /** HU-483 · por asesor (si la venta no tiene asesor, cuenta el cajero). */
  bySalesperson: Array<{ operatorId: number; name: string; sales: number; tickets: number }>
  byLocation: Array<{ locationId: number; sales: number; tickets: number }>
  openSessions: number
  alerts: PosAlert[]
}

/** Agrega ventas POS por caja, cajero y sede. PURA. */
export function summarizePosSales(orders: Array<{ total: number; pos_device_id: number | null; pos_operator_id: number | null; salesperson_id?: number | null; fulfillment_location_id: number | null }>, names: { devices: Map<number, string>; operators: Map<number, string> }) {
  const dev = new Map<number, { sales: number; tickets: number }>(), op = new Map<number, { sales: number; tickets: number }>(), sp = new Map<number, { sales: number; tickets: number }>(), loc = new Map<number, { sales: number; tickets: number }>()
  let sales = 0
  const add = (m: Map<number, { sales: number; tickets: number }>, k: number | null, v: number) => { if (k == null) return; const e = m.get(k) ?? { sales: 0, tickets: 0 }; e.sales += v; e.tickets += 1; m.set(k, e) }
  for (const o of orders) { const v = Number(o.total) || 0; sales += v; add(dev, o.pos_device_id, v); add(op, o.pos_operator_id, v); add(sp, o.salesperson_id ?? o.pos_operator_id, v); add(loc, o.fulfillment_location_id, v) }
  return {
    sales, tickets: orders.length, avgTicket: orders.length ? Math.round(sales / orders.length) : 0,
    byDevice: [...dev].map(([deviceId, e]) => ({ deviceId, name: names.devices.get(deviceId) ?? `#${deviceId}`, ...e })).sort((a, b) => b.sales - a.sales),
    byOperator: [...op].map(([operatorId, e]) => ({ operatorId, name: names.operators.get(operatorId) ?? `#${operatorId}`, ...e })).sort((a, b) => b.sales - a.sales),
    bySalesperson: [...sp].map(([operatorId, e]) => ({ operatorId, name: names.operators.get(operatorId) ?? `#${operatorId}`, ...e })).sort((a, b) => b.sales - a.sales),
    byLocation: [...loc].map(([locationId, e]) => ({ locationId, ...e })).sort((a, b) => b.sales - a.sales),
  }
}

export async function getPosDashboard(db: Db, tenantId: string, opts: { since: string; now?: number }): Promise<PosDashboard> {
  const now = opts.now ?? Date.now()
  const [{ data: orders }, devices, operators, { data: open }, { data: closed }, { data: flagged }] = await Promise.all([
    t(db).from('orders').select('total, pos_device_id, pos_operator_id, salesperson_id, fulfillment_location_id').eq('tenant_id', tenantId).eq('channel', 'pos').neq('status', 'cancelled').gte('created_at', opts.since).limit(20000),
    listPosDevices(db, tenantId),
    listPosOperators(db, tenantId),
    t(db).from('cash_sessions').select('id, device_id, opened_at').eq('tenant_id', tenantId).eq('status', 'open'),
    t(db).from('cash_sessions').select('id, device_id, closed_at, difference').eq('tenant_id', tenantId).eq('status', 'closed').gte('closed_at', opts.since),
    t(db).from('orders').select('id, pos_ticket, pos_flags').eq('tenant_id', tenantId).eq('channel', 'pos').gte('created_at', opts.since).neq('pos_flags', '{}').limit(200),
  ])
  const dn = new Map(devices.map((d) => [d.id, d.name]))
  const s = summarizePosSales((orders ?? []) as never, { devices: dn, operators: new Map(operators.map((o) => [o.id, o.name])) })
  const settings = await getPosSettings(db, tenantId)
  const { data: locks } = await t(db).from('audit_log').select('created_at').eq('tenant_id', tenantId).eq('action', 'pos.pairing_locked').gte('created_at', new Date(Date.now() - 86400_000).toISOString()).limit(20)
  const alerts = posAlerts({
    pairingLocks: ((locks ?? []) as Array<{ created_at: string }>).map((x) => ({ at: x.created_at })),
    now, thresholds: { offlineMinutes: settings.alertOfflineMinutes, sessionHours: settings.alertSessionHours },
    devices: devices.map((d) => ({ id: d.id, name: d.name, status: d.status, lastSeenAt: d.last_seen_at, pendingEvents: d.pending_events })),
    openSessions: ((open ?? []) as Array<{ id: number; device_id: number; opened_at: string }>).map((x) => ({ id: x.id, deviceName: dn.get(x.device_id) ?? `#${x.device_id}`, openedAt: x.opened_at })),
    closedSessions: ((closed ?? []) as Array<{ id: number; device_id: number; closed_at: string; difference: number | null }>).map((x) => ({ id: x.id, deviceName: dn.get(x.device_id) ?? `#${x.device_id}`, closedAt: x.closed_at, difference: x.difference == null ? null : Number(x.difference) })),
    flaggedOrders: ((flagged ?? []) as Array<{ id: number; pos_ticket: string | null; pos_flags: string[] }>).map((o) => ({ id: o.id, ticket: o.pos_ticket, flags: o.pos_flags ?? [] })),
  })
  return { ...s, openSessions: (open ?? []).length, alerts }
}

// ── HU-486 · Configuración de la caja ────────────────────────────────────────

const SETTINGS_COLS = 'max_discount_pct, lock_after_minutes, max_pin_attempts, customer_retention_months, receipt_header, receipt_footer, tip_percents, alert_offline_minutes, alert_session_hours, blind_count, close_requires_supervisor, approve_new_devices'

export async function getPosSettings(db: Db, tenantId: string): Promise<PosSettings> {
  const { data } = await t(db).from('pos_settings').select(SETTINGS_COLS).eq('tenant_id', tenantId).maybeSingle()
  const r = data as Record<string, unknown> | null
  if (!r) return normalizePosSettings(null)
  return normalizePosSettings({
    maxDiscountPct: Number(r.max_discount_pct), lockAfterMinutes: Number(r.lock_after_minutes), maxPinAttempts: Number(r.max_pin_attempts),
    customerRetentionMonths: Number(r.customer_retention_months), receiptHeader: (r.receipt_header as string | null) ?? null, receiptFooter: String(r.receipt_footer ?? ''),
    tipPercents: (r.tip_percents as number[] | null) ?? undefined, alertOfflineMinutes: Number(r.alert_offline_minutes), alertSessionHours: Number(r.alert_session_hours),
    blindCount: r.blind_count === true, closeRequiresSupervisor: r.close_requires_supervisor === true, approveNewDevices: r.approve_new_devices === true,
    ...(await getExtraSettings(db, tenantId)),
  })
}

/**
 * Configuración de columnas posteriores (HU-510 etiquetas de báscula, migración
 * 122; HU-505 QR de pago, migración 125). Cada una se lee aparte para que la
 * falta de una migración no apague la otra.
 */
async function getExtraSettings(db: Db, tenantId: string): Promise<{ scaleBarcode: ScaleBarcodeConfig; qrPayment: QrPaymentConfig; requireSalesperson: boolean; goalsDigest: boolean }> {
  const col = async <T,>(name: string): Promise<T | null> => {
    const { data, error } = await t(db).from('pos_settings').select(name).eq('tenant_id', tenantId).maybeSingle()
    return error ? null : (((data as Record<string, unknown> | null)?.[name] as T | undefined) ?? null)
  }
  const [scale, qr, reqSp, digest] = await Promise.all([col<Partial<ScaleBarcodeConfig>>('scale_barcode'), col<Partial<QrPaymentConfig>>('qr_payment'), col<boolean>('require_salesperson'), col<boolean>('goals_digest')])
  return { scaleBarcode: normalizeScaleBarcode(scale), qrPayment: normalizeQrPayment(qr), requireSalesperson: reqSp === true, goalsDigest: digest === true }
}

export async function savePosSettings(db: Db, tenantId: string, input: Partial<PosSettings>): Promise<PosSettings> {
  const s = normalizePosSettings({ ...(await getPosSettings(db, tenantId)), ...input })
  const { error } = await t(db).from('pos_settings').upsert({
    tenant_id: tenantId, max_discount_pct: s.maxDiscountPct, lock_after_minutes: s.lockAfterMinutes, max_pin_attempts: s.maxPinAttempts,
    customer_retention_months: s.customerRetentionMonths, receipt_header: s.receiptHeader, receipt_footer: s.receiptFooter, tip_percents: s.tipPercents,
    alert_offline_minutes: s.alertOfflineMinutes, alert_session_hours: s.alertSessionHours, blind_count: s.blindCount, close_requires_supervisor: s.closeRequiresSupervisor, approve_new_devices: s.approveNewDevices, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' })
  if (error) throw new Error(error.message)
  if (input.scaleBarcode) {
    const { error: e2 } = await t(db).from('pos_settings').update({ scale_barcode: s.scaleBarcode }).eq('tenant_id', tenantId)
    // Sin la migración 122 solo falla si de verdad se quiere activar.
    if (e2 && s.scaleBarcode.enabled) throw new Error('Para usar etiquetas de báscula aplica la migración e17/122_pos_weight_sale.')
  }
  if (input.qrPayment) {
    const { error: e3 } = await t(db).from('pos_settings').update({ qr_payment: s.qrPayment }).eq('tenant_id', tenantId)
    if (e3 && s.qrPayment.enabled) throw new Error('Para cobrar con QR aplica la migración e17/125_pos_qr_payment.')
  }
  if (input.requireSalesperson !== undefined) {
    const { error: e4 } = await t(db).from('pos_settings').update({ require_salesperson: s.requireSalesperson }).eq('tenant_id', tenantId)
    if (e4 && s.requireSalesperson) throw new Error('Para exigir asesor aplica la migración e17/130_pos_salesperson_goals.')
  }
  if (input.goalsDigest !== undefined) {
    const { error: e5 } = await t(db).from('pos_settings').update({ goals_digest: s.goalsDigest }).eq('tenant_id', tenantId)
    if (e5 && s.goalsDigest) throw new Error('Para el resumen de metas por correo aplica la migración e17/132_pos_goals_digest.')
  }
  return s
}

// ── HU-487 · Reporte del POS ─────────────────────────────────────────────────

export interface PosReport {
  from: string; to: string
  totals: { sales: number; tickets: number; avgTicket: number; returns: number; refunded: number }
  byDayMethod: PosReportRow[]
  byMethod: Array<{ method: TenderMethod; label: string; amount: number }>
  byDevice: Array<{ deviceId: number; name: string; sales: number; tickets: number }>
  bySalesperson: Array<{ operatorId: number; name: string; sales: number; tickets: number }>
}

/** Rango [from, to] inclusivo (YYYY-MM-DD, UTC). */
export async function getPosReport(db: Db, tenantId: string, opts: { from: string; to: string; decimals?: number }): Promise<PosReport> {
  const dec = opts.decimals ?? 2
  const toEx = new Date(`${opts.to}T00:00:00.000Z`); toEx.setUTCDate(toEx.getUTCDate() + 1)
  const { data: orders } = await t(db).from('orders').select('id, total, created_at, status, pos_device_id, pos_operator_id, salesperson_id, fulfillment_location_id, refunded_amount')
    .eq('tenant_id', tenantId).eq('channel', 'pos').neq('status', 'cancelled').gte('created_at', `${opts.from}T00:00:00.000Z`).lt('created_at', toEx.toISOString()).limit(50000)
  const rows = (orders ?? []) as Array<{ id: number; total: number; created_at: string; pos_device_id: number | null; pos_operator_id: number | null; salesperson_id: number | null; fulfillment_location_id: number | null; refunded_amount: number | null }>
  const ids = rows.map((o) => o.id)
  const tenders: Array<{ order_id: number; method: TenderMethod; amount: number; change: number }> = []
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await t(db).from('pos_tenders').select('order_id, method, amount, change').eq('tenant_id', tenantId).in('order_id', ids.slice(i, i + 500))
    tenders.push(...((data ?? []) as typeof tenders))
  }
  const createdAt = new Map(rows.map((o) => [o.id, o.created_at]))
  const byDayMethod = posSalesByDayAndMethod(tenders.map((x) => ({ createdAt: createdAt.get(x.order_id) ?? opts.from, method: x.method, amount: Number(x.amount), change: Number(x.change), orderId: x.order_id })), dec)
  const methodMap = new Map<TenderMethod, number>()
  for (const r of byDayMethod) methodMap.set(r.method, roundMoney((methodMap.get(r.method) ?? 0) + r.amount, dec))
  const [devices, operators] = await Promise.all([listPosDevices(db, tenantId), listPosOperators(db, tenantId)])
  const s = summarizePosSales(rows, { devices: new Map(devices.map((d) => [d.id, d.name])), operators: new Map(operators.map((o) => [o.id, o.name])) })
  const refunded = roundMoney(rows.reduce((n, o) => n + Number(o.refunded_amount ?? 0), 0), dec)
  return {
    from: opts.from, to: opts.to,
    totals: { sales: roundMoney(s.sales, dec), tickets: s.tickets, avgTicket: s.avgTicket, returns: rows.filter((o) => Number(o.refunded_amount ?? 0) > 0).length, refunded },
    byDayMethod, byMethod: [...methodMap].map(([method, amount]) => ({ method, label: TENDER_METHODS[method] ?? method, amount })).sort((a, b) => b.amount - a.amount),
    byDevice: s.byDevice, bySalesperson: s.bySalesperson,
  }
}

/** CSV del reporte: una fila por día y medio de pago. */
export function posReportToCsv(r: PosReport): string {
  return objectsToCsv(['fecha', 'medio', 'monto', 'tiquetes'], r.byDayMethod.map((x) => ({ fecha: x.date, medio: TENDER_METHODS[x.method] ?? x.method, monto: x.amount, tiquetes: x.tickets })))
}

// ── HU-488 · Detalle de un arqueo ────────────────────────────────────────────

export interface CashSessionDetail {
  session: { id: number; device_id: number; device_name: string; opened_at: string; closed_at: string | null; opening_float: number; expected: Record<string, number> | null; counted: Record<string, number> | null; difference: number | null; status: string; note: string | null; opened_by: string | null; closed_by: string | null }
  sales: Array<{ id: number; order_number: string; ticket: string | null; created_at: string; total: number; operator: string | null; salespersonId: number | null; salesperson: string | null; refunded: number; flags: string[]; tenders: Array<{ method: TenderMethod; label: string; amount: number; change: number }> }>
  movements: Array<{ id: number; kind: 'in' | 'out'; method: string; amount: number; reason: string; created_at: string; operator: string | null }>
}

export async function getCashSessionDetail(db: Db, tenantId: string, sessionId: number): Promise<CashSessionDetail | null> {
  const { data: s } = await t(db).from('cash_sessions').select('id, device_id, opened_at, closed_at, opening_float, expected, counted, difference, status, note, opened_by, closed_by').eq('tenant_id', tenantId).eq('id', sessionId).maybeSingle()
  if (!s) return null
  const sess = s as { id: number; device_id: number; opened_at: string; closed_at: string | null; opening_float: number; expected: Record<string, number> | null; counted: Record<string, number> | null; difference: number | null; status: string; note: string | null; opened_by: number | null; closed_by: number | null }
  const [devices, operators, { data: orders }, { data: moves }] = await Promise.all([
    listPosDevices(db, tenantId), listPosOperators(db, tenantId),
    t(db).from('orders').select('id, order_number, pos_ticket, created_at, total, pos_operator_id, salesperson_id, refunded_amount, pos_flags').eq('tenant_id', tenantId).eq('cash_session_id', sessionId).order('created_at').limit(5000),
    t(db).from('cash_movements').select('id, kind, method, amount, reason, created_at, operator_id').eq('tenant_id', tenantId).eq('session_id', sessionId).order('created_at'),
  ])
  const opName = new Map(operators.map((o) => [o.id, o.name]))
  const orderRows = (orders ?? []) as Array<{ id: number; order_number: string; pos_ticket: string | null; created_at: string; total: number; pos_operator_id: number | null; salesperson_id: number | null; refunded_amount: number | null; pos_flags: string[] | null }>
  const tenders = new Map<number, CashSessionDetail['sales'][number]['tenders']>()
  for (let i = 0; i < orderRows.length; i += 500) {
    const { data } = await t(db).from('pos_tenders').select('order_id, method, amount, change').eq('tenant_id', tenantId).in('order_id', orderRows.slice(i, i + 500).map((o) => o.id))
    for (const x of (data ?? []) as Array<{ order_id: number; method: TenderMethod; amount: number; change: number }>) {
      tenders.set(x.order_id, [...(tenders.get(x.order_id) ?? []), { method: x.method, label: TENDER_METHODS[x.method] ?? x.method, amount: Number(x.amount), change: Number(x.change) }])
    }
  }
  return {
    session: { ...sess, opening_float: Number(sess.opening_float), device_name: devices.find((d) => d.id === sess.device_id)?.name ?? `#${sess.device_id}`, opened_by: sess.opened_by ? opName.get(sess.opened_by) ?? null : null, closed_by: sess.closed_by ? opName.get(sess.closed_by) ?? null : null },
    sales: orderRows.map((o) => ({ id: o.id, order_number: o.order_number, ticket: o.pos_ticket, created_at: o.created_at, total: Number(o.total), operator: o.pos_operator_id ? opName.get(o.pos_operator_id) ?? null : null, salespersonId: o.salesperson_id ?? o.pos_operator_id ?? null, salesperson: (o.salesperson_id ?? o.pos_operator_id) ? opName.get((o.salesperson_id ?? o.pos_operator_id)!) ?? null : null, refunded: Number(o.refunded_amount ?? 0), flags: o.pos_flags ?? [], tenders: tenders.get(o.id) ?? [] })),
    movements: ((moves ?? []) as Array<{ id: number; kind: 'in' | 'out'; method: string | null; amount: number; reason: string; created_at: string; operator_id: number | null }>).map((m) => ({ id: m.id, kind: m.kind, method: m.method ?? 'cash', amount: Number(m.amount), reason: m.reason, created_at: m.created_at, operator: m.operator_id ? opName.get(m.operator_id) ?? null : null })),
  }
}

// ── HU-512 · metas y comisiones por asesor ──────────────────────────────────

async function salesByOperator(db: Db, tenantId: string, period: string, operatorId?: number): Promise<Map<number, { net: number; tickets: number }>> {
  const { from, to } = goalPeriodRange(period)
  const rows: Array<{ salesperson_id: number | null; total: number; tip_amount: number | null; refunded_amount: number | null }> = []
  for (let page = 0; page < 50; page++) {
    let q = t(db).from('orders').select('salesperson_id, total, tip_amount, refunded_amount').eq('tenant_id', tenantId).eq('channel', 'pos')
      .in('payment_status', ['approved', 'refunded']).gte('created_at', from).lt('created_at', to).not('salesperson_id', 'is', null)
    if (operatorId) q = q.eq('salesperson_id', operatorId)
    const { data, error } = await q.order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as typeof rows))
    if ((data ?? []).length < 1000) break
  }
  return netSalesBySalesperson(rows)
}

/** HU-512 · metas del mes con el avance de cada asesor (incluye asesores con ventas y sin meta). */
export async function listPosGoals(db: Db, tenantId: string, period: string, decimals = 2): Promise<PosGoalRow[]> {
  const [{ data: goals, error }, { data: ops }, sales] = await Promise.all([
    t(db).from('pos_goals').select('id, operator_id, period, target, commission_pct, bonus_pct').eq('tenant_id', tenantId).eq('period', period),
    t(db).from('pos_operators').select('id, name, active').eq('tenant_id', tenantId),
    salesByOperator(db, tenantId, period),
  ])
  if (error) throw new Error(error.message)
  const names = new Map(((ops ?? []) as Array<{ id: number; name: string; active: boolean }>).map((o) => [o.id, o]))
  const byOp = new Map(((goals ?? []) as Array<{ id: number; operator_id: number; target: number; commission_pct: number; bonus_pct: number }>).map((g) => [g.operator_id, g]))
  const ids = new Set<number>([...byOp.keys(), ...sales.keys(), ...[...names.values()].filter((o) => o.active).map((o) => o.id)])
  return [...ids].map((operatorId) => {
    const g = byOp.get(operatorId)
    const goal: PosGoal = { id: g?.id, operatorId, period, target: Number(g?.target ?? 0), commissionPct: Number(g?.commission_pct ?? 0), bonusPct: Number(g?.bonus_pct ?? 0) }
    const s = sales.get(operatorId) ?? { net: 0, tickets: 0 }
    return { ...goal, operatorName: names.get(operatorId)?.name ?? `#${operatorId}`, net: s.net, tickets: s.tickets, hasGoal: !!g, ...goalProgress(goal, s.net, decimals) }
  }).sort((a, b) => b.net - a.net || a.operatorName.localeCompare(b.operatorName))
}

export async function upsertPosGoal(db: Db, tenantId: string, goal: PosGoal): Promise<void> {
  const { data: op } = await t(db).from('pos_operators').select('id').eq('tenant_id', tenantId).eq('id', goal.operatorId).maybeSingle()
  if (!op) throw new Error('Asesor no encontrado.')
  const { error } = await t(db).from('pos_goals').upsert({
    tenant_id: tenantId, operator_id: goal.operatorId, period: goal.period, target: goal.target, commission_pct: goal.commissionPct, bonus_pct: goal.bonusPct, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id,operator_id,period' })
  if (error) throw new Error(error.message)
}

export async function deletePosGoal(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('pos_goals').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error(error.message)
}

/** Copia las metas de un mes a otro (solo las que no existen en el destino). */
export async function copyPosGoals(db: Db, tenantId: string, from: string, to: string): Promise<number> {
  const [{ data: src }, { data: dst }] = await Promise.all([
    t(db).from('pos_goals').select('operator_id, target, commission_pct, bonus_pct').eq('tenant_id', tenantId).eq('period', from),
    t(db).from('pos_goals').select('operator_id').eq('tenant_id', tenantId).eq('period', to),
  ])
  const have = new Set(((dst ?? []) as Array<{ operator_id: number }>).map((r) => r.operator_id))
  const rows = ((src ?? []) as Array<{ operator_id: number; target: number; commission_pct: number; bonus_pct: number }>).filter((r) => !have.has(r.operator_id))
    .map((r) => ({ tenant_id: tenantId, operator_id: r.operator_id, period: to, target: r.target, commission_pct: r.commission_pct, bonus_pct: r.bonus_pct }))
  if (!rows.length) return 0
  const { error } = await t(db).from('pos_goals').insert(rows)
  if (error) throw new Error(error.message)
  return rows.length
}

export function posGoalsToCsv(rows: PosGoalRow[]): string {
  return objectsToCsv(['asesor', 'mes', 'meta', 'ventas_netas', 'tiquetes', 'avance_pct', 'cumplida', 'comision_pct', 'comision', 'bono_pct', 'bono', 'total'], rows.map((r) => ({
    asesor: r.operatorName, mes: r.period, meta: r.target, ventas_netas: r.net, tiquetes: r.tickets, avance_pct: r.progressPct, cumplida: r.achieved ? 'si' : 'no',
    comision_pct: r.commissionPct, comision: r.commission, bono_pct: r.bonusPct, bono: r.bonus, total: r.earned,
  })))
}

/** HU-512 · avance del asesor en la caja (mes en curso). null sin la migración 123. */
export async function posOperatorGoal(db: Db, device: AuthedDevice, operatorId: number, period: string, decimals = 2): Promise<PosGoalRow | null> {
  const { data: g, error } = await t(db).from('pos_goals').select('id, target, commission_pct, bonus_pct').eq('tenant_id', device.tenantId).eq('operator_id', operatorId).eq('period', period).maybeSingle()
  if (error) return null
  const { data: op } = await t(db).from('pos_operators').select('name').eq('tenant_id', device.tenantId).eq('id', operatorId).maybeSingle()
  if (!op) return null
  const s = (await salesByOperator(db, device.tenantId, period, operatorId)).get(operatorId) ?? { net: 0, tickets: 0 }
  const row = g as { id: number; target: number; commission_pct: number; bonus_pct: number } | null
  const goal: PosGoal = { id: row?.id, operatorId, period, target: Number(row?.target ?? 0), commissionPct: Number(row?.commission_pct ?? 0), bonusPct: Number(row?.bonus_pct ?? 0) }
  return { ...goal, operatorName: (op as { name: string }).name, net: s.net, tickets: s.tickets, hasGoal: !!row, ...goalProgress(goal, s.net, decimals) }
}

// ── HU-522 · corrección del asesor de una venta ─────────────────────────────

/** ¿La venta todavía se puede corregir? Solo del mes actual o del anterior (UTC). PURA. */
export function salespersonEditable(createdAt: string, now: Date = new Date()): boolean {
  const d = new Date(createdAt)
  if (Number.isNaN(d.getTime())) return false
  const months = (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + (now.getUTCMonth() - d.getUTCMonth())
  return months >= 0 && months <= 1
}

/**
 * Cambia el asesor de una venta de la caja. Solo ventas del canal POS, del mes
 * actual o del anterior (las comisiones más viejas ya se liquidaron) y hacia un
 * asesor de la tienda. Devuelve el asesor anterior y el nuevo (para la auditoría).
 */
export async function reassignSalesperson(db: Db, tenantId: string, orderId: number, operatorId: number, now: Date = new Date(), scope: number[] | null = null): Promise<{ orderNumber: string; ticket: string | null; from: { id: number | null; name: string | null }; to: { id: number; name: string } }> {
  const { data: o } = await t(db).from('orders').select('id, order_number, pos_ticket, channel, created_at, salesperson_id, pos_operator_id, pos_flags, pos_device_id').eq('tenant_id', tenantId).eq('id', orderId).maybeSingle()
  const order = o as { id: number; order_number: string; pos_ticket: string | null; channel: string; created_at: string; salesperson_id: number | null; pos_operator_id: number | null; pos_flags: string[] | null; pos_device_id: number | null } | null
  if (!order || order.channel !== 'pos') throw new Error('Venta de la caja no encontrada.')
  if (!salespersonEditable(order.created_at, now)) throw new Error('Solo se pueden corregir ventas del mes actual o del anterior.')
  const ops = await listPosOperators(db, tenantId)
  const target = ops.find((x) => x.id === operatorId)
  if (!target) throw new Error('Asesor no encontrado.')
  // HU-524 · un supervisor de sede solo corrige ventas de sus sedes, hacia asesores de esa sede.
  if (scope !== null) {
    const { data: dev } = order.pos_device_id ? await t(db).from('pos_devices').select('location_id').eq('tenant_id', tenantId).eq('id', order.pos_device_id).maybeSingle() : { data: null }
    const loc = (dev as { location_id?: number } | null)?.location_id ?? null
    if (!locationInScope(loc, scope)) throw new Error('Esta venta es de una sede que no administras.')
    if (target.location_ids && target.location_ids.length && !target.location_ids.includes(loc!)) throw new Error('Ese asesor no trabaja en la sede de la venta.')
  }
  const prevId = order.salesperson_id ?? order.pos_operator_id ?? null
  const { error } = await patchTenantOrder(db, tenantId, orderId, { salesperson_id: operatorId, pos_flags: (order.pos_flags ?? []).filter((f) => f !== 'no_salesperson'), updated_at: now.toISOString() })
  if (error) throw new Error('No se pudo cambiar el asesor.')
  return { orderNumber: order.order_number, ticket: order.pos_ticket, from: { id: prevId, name: ops.find((x) => x.id === prevId)?.name ?? null }, to: { id: target.id, name: target.name } }
}

// ── HU-523 · metas por sede ─────────────────────────────────────────────────

/** Metas del mes por sede con su avance y el cuadre con las metas de los asesores. Sin la migración 130 → sin metas de sede. */
export async function listLocationGoals(db: Db, tenantId: string, period: string): Promise<{ rows: LocationGoalRow[]; unassignedAdvisorTargets: number }> {
  const { from, to } = goalPeriodRange(period)
  const orders: Array<{ pos_device_id: number | null; total: number; tip_amount: number | null; refunded_amount: number | null }> = []
  for (let page = 0; page < 50; page++) {
    const { data, error } = await t(db).from('orders').select('pos_device_id, total, tip_amount, refunded_amount').eq('tenant_id', tenantId).eq('channel', 'pos')
      .in('payment_status', ['approved', 'refunded']).gte('created_at', from).lt('created_at', to).order('id').range(page * 1000, page * 1000 + 999)
    if (error) throw new Error(error.message)
    orders.push(...((data ?? []) as typeof orders))
    if ((data ?? []).length < 1000) break
  }
  const [{ data: locs }, goalsRes, { data: advisorGoals }, devices, ops] = await Promise.all([
    t(db).from('locations').select('id, name, active').eq('tenant_id', tenantId),
    t(db).from('pos_location_goals').select('id, location_id, target').eq('tenant_id', tenantId).eq('period', period),
    t(db).from('pos_goals').select('operator_id, target').eq('tenant_id', tenantId).eq('period', period),
    listPosDevices(db, tenantId),
    listPosOperators(db, tenantId),
  ])
  const goals = goalsRes.error ? [] : ((goalsRes.data ?? []) as Array<{ id: number; location_id: number; target: number }>)
  return buildLocationGoals({
    locations: ((locs ?? []) as Array<{ id: number; name: string; active: boolean | null }>).filter((l) => l.active !== false),
    goals, orders,
    deviceLocation: new Map(devices.map((d) => [d.id, (d as unknown as { location_id: number }).location_id])),
    advisorGoals: (advisorGoals ?? []) as Array<{ operator_id: number; target: number }>,
    operatorLocations: new Map(ops.map((o) => [o.id, o.location_ids])),
  })
}

export async function saveLocationGoal(db: Db, tenantId: string, g: { locationId: number; period: string; target: number }): Promise<void> {
  const { error } = await t(db).from('pos_location_goals').upsert(
    { tenant_id: tenantId, location_id: g.locationId, period: g.period, target: g.target, updated_at: new Date().toISOString() },
    { onConflict: 'tenant_id,location_id,period' })
  if (error) throw new Error(/pos_location_goals/.test(error.message) ? 'Para metas por sede aplica la migración e17/130_pos_salesperson_goals.' : 'No se pudo guardar la meta de la sede.')
}

export async function deleteLocationGoal(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('pos_location_goals').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo quitar la meta de la sede.')
}

// ── HU-524 · supervisores de sede en el panel ───────────────────────────────

export interface PanelSupervisor { id: number; email: string; locationIds: number[] }

export async function listPanelSupervisors(db: Db, tenantId: string): Promise<PanelSupervisor[]> {
  const { data, error } = await t(db).from('pos_panel_supervisors').select('id, email, location_ids').eq('tenant_id', tenantId).order('email')
  if (error) return []
  return ((data ?? []) as Array<{ id: number; email: string; location_ids: number[] }>).map((r) => ({ id: r.id, email: r.email, locationIds: (r.location_ids ?? []).map(Number) }))
}

export async function savePanelSupervisor(db: Db, tenantId: string, v: { email: string; locationIds: number[] }): Promise<void> {
  const { error } = await t(db).from('pos_panel_supervisors').upsert(
    { tenant_id: tenantId, email: v.email, location_ids: v.locationIds, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,email' })
  if (error) throw new Error(/pos_panel_supervisors/.test(error.message) ? 'Para supervisores de sede aplica la migración e17/131_pos_panel_supervisors.' : 'No se pudo guardar el supervisor.')
}

export async function deletePanelSupervisor(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('pos_panel_supervisors').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo quitar el supervisor.')
}

/** Sedes que el usuario del panel supervisa (null = no es supervisor de sede o falta la migración). */
export async function getPanelSupervisorScope(db: Db, tenantId: string, email: string): Promise<number[] | null> {
  const { data, error } = await t(db).from('pos_panel_supervisors').select('location_ids').eq('tenant_id', tenantId).eq('email', email.trim().toLowerCase()).maybeSingle()
  if (error || !data) return null
  const ids = ((data as { location_ids: number[] }).location_ids ?? []).map(Number)
  return ids.length ? ids : null
}

/** Sedes del asesor de una meta (para validar el alcance al quitarla). */
export async function posGoalOperatorLocations(db: Db, tenantId: string, goalId: number): Promise<{ found: boolean; locations: number[] | null }> {
  const { data } = await t(db).from('pos_goals').select('operator_id').eq('tenant_id', tenantId).eq('id', goalId).maybeSingle()
  if (!data) return { found: false, locations: null }
  const op = (await listPosOperators(db, tenantId)).find((o) => o.id === (data as { operator_id: number }).operator_id)
  return { found: true, locations: op?.location_ids ?? null }
}

/** Sede de una meta de sede. */
export async function locationGoalLocation(db: Db, tenantId: string, id: number): Promise<number | null> {
  const { data } = await t(db).from('pos_location_goals').select('location_id').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  return (data as { location_id: number } | null)?.location_id ?? null
}

/** ¿El supervisor puede gestionar la meta de este asesor? */
export async function canManageOperatorGoal(db: Db, tenantId: string, operatorId: number, scope: number[] | null): Promise<boolean> {
  if (scope === null) return true
  const op = (await listPosOperators(db, tenantId)).find((o) => o.id === operatorId)
  return !!op && operatorInScope(op.location_ids, scope)
}

// ── HU-526 · resumen de metas por correo ────────────────────────────────────

/** Correos opcionales de los asesores (vacío si falta la migración 132). Nunca viajan a la caja. */
export async function listOperatorEmails(db: Db, tenantId: string): Promise<Map<number, string>> {
  const { data, error } = await t(db).from('pos_operators').select('id, email').eq('tenant_id', tenantId).not('email', 'is', null)
  if (error) return new Map()
  return new Map(((data ?? []) as Array<{ id: number; email: string | null }>).filter((r) => r.email).map((r) => [Number(r.id), r.email!]))
}

export async function setOperatorEmail(db: Db, tenantId: string, id: number, email: string | null): Promise<void> {
  const { error } = await t(db).from('pos_operators').update({ email, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error(/email/.test(error.message) ? 'Para guardar el correo del asesor aplica la migración e17/132_pos_goals_digest.' : 'No se pudo guardar el correo.')
}

/** Estado del resumen de una tienda (apagado si falta la migración). */
export async function getGoalsDigestState(db: Db, tenantId: string): Promise<{ enabled: boolean; sentAt: string | null }> {
  const { data, error } = await t(db).from('pos_settings').select('goals_digest, goals_digest_sent_at').eq('tenant_id', tenantId).maybeSingle()
  if (error || !data) return { enabled: false, sentAt: null }
  const r = data as { goals_digest: boolean | null; goals_digest_sent_at: string | null }
  return { enabled: r.goals_digest === true, sentAt: r.goals_digest_sent_at }
}

export async function markGoalsDigestSent(db: Db, tenantId: string, at: Date = new Date()): Promise<void> {
  await t(db).from('pos_settings').update({ goals_digest_sent_at: at.toISOString() }).eq('tenant_id', tenantId)
}

/** Tiendas de la BD compartida con el resumen activo (lectura cross-tenant solo de `tenant_id`). */
export async function listTenantsWithGoalsDigest(db: Db): Promise<string[]> {
  const { data, error } = await t(db).from('pos_settings').select('tenant_id').eq('goals_digest', true)
  if (error) return []
  return ((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id)
}

