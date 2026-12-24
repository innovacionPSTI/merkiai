/**
 * E25 · Motor de la caja (ADR-015 §2.2–§2.6, §2.13a): réplica local, cola
 * persistente de eventos cifrada con el secreto del equipo, numeración con el
 * prefijo de la caja, sincronización por lotes idempotente, clientes cifrados y
 * borrado por revocación. Sin dependencias de React: se prueba con un KV en memoria.
 */
import { POS_CONTRACT_VERSION, ticketNumber, type PosEvent, type PosEventResult, type PosEventType, type PosCatalogItem, type PosOperator, type PosTable, type PosConfig, type PosCustomer } from '@merkiai/database/pos'
import type { KV } from './kv'
import { deviceKey, sealJson, openJson, storeDataKey, unlockDataKey, blindIndex, uuid, type Sealed, type DataKeys } from './crypto'

export const APP_VERSION = '1.1.0'
const BATCH = 50

export interface DeviceInfo { id: number; name: string; prefix: string; locationId: number; tenantId: string }
export interface Replica { config: PosConfig; catalog: PosCatalogItem[]; catalogVersion: string; operators: PosOperator[]; tables: PosTable[]; fetchedAt: string }
export interface CashSession { ref: string; openedAt: string; operatorId: number; openingFloat: number }
export interface LocalSale { eventId: string; ticket: string; sessionRef: string; at: string; total: number; change: number; tip?: number; lines: Array<{ variantId: number; name: string; qty: number; price: number }>; tenders: Array<{ method: string; amount: number }>; customerId?: string | null; returned: number; salesperson?: string | null; benefits?: Array<{ label: string; amount: number }>; points?: number }
export interface StoredCustomer { id: string; idxDoc: string | null; idxPhone: string | null; blob: Sealed; updatedAt: string }
export interface CashMove { sessionRef: string; kind: 'in' | 'out'; amount: number; reason: string; at: string; method?: 'cash' | 'card_terminal' | 'transfer' }
export interface Tab { tableLabel: string; lines: Array<{ variantId: number; name: string; variantLabel: string; qty: number; unitPrice: number; listPrice: number; note?: string; sentQty?: number; modifiers?: Array<{ id?: number; name: string; priceDelta: number }> }>; openedAt: string }

export type SyncOutcome = { ok: true; sent: number; pending: number } | { ok: false; reason: 'offline' | 'revoked' | 'unpaired' | 'update_required' | 'error'; pending: number }

export class PosEngine {
  device: DeviceInfo | null = null
  replica: Replica | null = null
  session: CashSession | null = null
  history: LocalSale[] = []
  tabs: Record<string, Tab> = {}
  movements: CashMove[] = []
  rejected: Array<{ eventId: string; type: string; reason: string; at: string }> = []
  private queueCache: PosEvent[] = []
  private token: string | null = null

  constructor(private store: KV, private http: typeof fetch = (...a) => fetch(...a), private base = '') {}

  // ── Estado ────────────────────────────────────────────────────────────────
  async load(): Promise<void> {
    const dk = await deviceKey(this.store)
    this.device = (await this.store.get<DeviceInfo>('device')) ?? null
    const tok = await this.store.get<Sealed>('token')
    this.token = tok ? await openJson<string>(dk, tok) : null
    this.replica = (await this.store.get<Replica>('replica')) ?? null
    this.session = (await this.store.get<CashSession>('session')) ?? null
    this.history = (await this.store.get<LocalSale[]>('history')) ?? []
    this.tabs = (await this.store.get<Record<string, Tab>>('tabs')) ?? {}
    this.movements = (await this.store.get<CashMove[]>('movements')) ?? []
    this.rejected = (await this.store.get<typeof this.rejected>('rejected')) ?? []
    this.awaiting = (await this.store.get<boolean>('awaiting')) === true
    const q = await this.store.get<Sealed>('queue')
    this.queueCache = q ? await openJson<PosEvent[]>(dk, q) : []
  }

  get paired() { return !!this.device && !!this.token }
  get pending() { return this.queueCache.length }
  /** HU-494 · emparejada pero esperando la aprobación del administrador. */
  awaiting = false
  queue(): readonly PosEvent[] { return this.queueCache }

  private async saveQueue() { await this.store.set('queue', await sealJson(await deviceKey(this.store), this.queueCache)) }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      'merkiai-pos-contract': String(POS_CONTRACT_VERSION),
      'merkiai-pos-pending': String(this.queueCache.length),
      'merkiai-pos-app': APP_VERSION,
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
    }
  }

  // ── Emparejar y réplica ───────────────────────────────────────────────────
  async pair(code: string): Promise<{ ok: true } | { ok: false; message: string }> {
    let res: Response
    try { res = await this.http(`${this.base}/api/pos/pair`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ code, appVersion: APP_VERSION }) }) }
    catch { return { ok: false, message: 'Sin conexión. Inténtalo de nuevo.' } }
    const d = await res.json().catch(() => ({})) as { token?: string; device?: DeviceInfo; dataKey?: string }
    // Mensaje genérico: no revela si el código existe, venció o ya se usó.
    if (res.status === 429) return { ok: false, message: 'Demasiados intentos. Espera unos minutos.' }
    if (!res.ok || !d.token || !d.device || !d.dataKey) return { ok: false, message: 'No se pudo emparejar. Verifica el código o solicita uno nuevo.' }
    this.token = d.token
    this.device = d.device
    await this.store.set('token', await sealJson(await deviceKey(this.store), d.token))
    await this.store.set('device', d.device)
    await storeDataKey(this.store, d.dataKey)
    await this.refresh()
    return { ok: true }
  }

  /** Baja la réplica (catálogo, precios, cajeros, mesas, clientes cifrados). */
  async refresh(): Promise<'ok' | 'offline' | 'revoked' | 'unpaired' | 'awaiting' | 'error'> {
    if (!this.token) return 'error'
    let res: Response
    try { res = await this.http(`${this.base}/api/pos/bootstrap`, { headers: this.headers() }) } catch { return 'offline' }
    if (res.status === 403) {
      const code = await this.lostAccess(res)
      if (code === 'awaiting') { this.awaiting = true; await this.store.set('awaiting', true); return 'awaiting' }
      if (code) return code
    }
    if (!res.ok) return 'error'
    if (this.awaiting) { this.awaiting = false; await this.store.del('awaiting') }
    const b = await res.json() as Replica & { customers: PosCustomer[]; dataKey: string; ticketSeq?: number }
    // HU-493 · al re-emparejar (otro equipo o tras borrar datos) la numeración sigue donde iba.
    if (Number(b.ticketSeq) > ((await this.store.get<number>('ticketSeq')) ?? 0)) await this.store.set('ticketSeq', Number(b.ticketSeq))
    if (b.dataKey) await storeDataKey(this.store, b.dataKey)
    this.replica = { config: b.config, catalog: b.catalog, catalogVersion: b.catalogVersion, operators: b.operators, tables: b.tables, fetchedAt: new Date().toISOString() }
    await this.store.set('replica', this.replica)
    const keys = await unlockDataKey(this.store)
    if (keys) await this.storeCustomers(keys, b.customers ?? [], b.config.customerRetentionMonths)
    return 'ok'
  }

  // ── Cola y sincronización ─────────────────────────────────────────────────
  async enqueue<T>(type: PosEventType, payload: T, eventId = uuid()): Promise<PosEvent<T>> {
    const ev: PosEvent<T> = { eventId, type, occurredAt: new Date().toISOString(), payload }
    this.queueCache.push(ev as PosEvent)
    await this.saveQueue()
    return ev
  }

  async syncNow(): Promise<SyncOutcome> {
    if (!this.token) return { ok: false, reason: 'error', pending: this.pending }
    let sent = 0
    while (this.queueCache.length) {
      const batch = this.queueCache.slice(0, BATCH)
      let res: Response
      try { res = await this.http(`${this.base}/api/pos/sync`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ events: batch }) }) }
      catch { return { ok: false, reason: 'offline', pending: this.pending } }
      if (res.status === 426) return { ok: false, reason: 'update_required', pending: this.pending }
      if (res.status === 403) { const code = await this.lostAccess(res); if (code && code !== 'awaiting') return { ok: false, reason: code, pending: this.pending } }
      if (!res.ok) return { ok: false, reason: 'error', pending: this.pending }
      const { results } = await res.json() as { results: PosEventResult[] }
      const done = new Set<string>()
      let stop = false
      for (const r of results) {
        if (r.status === 'error') { stop = true; break }
        done.add(r.eventId)
        if (r.status === 'rejected') {
          const ev = batch.find((e) => e.eventId === r.eventId)
          this.rejected.unshift({ eventId: r.eventId, type: ev?.type ?? '?', reason: r.reason, at: new Date().toISOString() })
        }
        if ((r.status === 'applied' || r.status === 'duplicate') && r.data && typeof r.data.customerId === 'string') await this.remapCustomer(r.eventId, r.data.customerId)
      }
      this.queueCache = this.queueCache.filter((e) => !done.has(e.eventId))
      sent += done.size
      await this.saveQueue()
      this.rejected = this.rejected.slice(0, 100)
      await this.store.set('rejected', this.rejected)
      if (stop || done.size === 0) break
    }
    return { ok: true, sent, pending: this.pending }
  }

  /** 403 `revoked` / `unpaired` (HU-493): la caja perdió el acceso → borra sus datos. */
  private async lostAccess(res: Response): Promise<'revoked' | 'unpaired' | 'awaiting' | null> {
    const e = await res.json().catch(() => ({})) as { error?: { code?: string } }
    const code = e.error?.code
    if (code === 'awaiting_approval') return 'awaiting'
    if (code !== 'revoked' && code !== 'unpaired') return null
    await this.wipe()
    return code
  }

  /**
   * HU-493 · Desempareja este equipo: exige cola vacía (sincronizada) y sin turno
   * abierto; el servidor deja la caja «Sin emparejar» y aquí se borra todo.
   */
  async unpair(supervisorId: number): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.token) return { ok: false, message: 'Esta caja no está emparejada.' }
    if (this.session) return { ok: false, message: 'Cierra la caja (arqueo) antes de desemparejar.' }
    const s = await this.syncNow()
    if (!s.ok && (s.reason === 'revoked' || s.reason === 'unpaired')) return { ok: true }
    if (this.pending > 0) return { ok: false, message: `Hay ${this.pending} operaciones sin sincronizar. Conéctate a internet y sincroniza antes de desemparejar.` }
    let res: Response
    try { res = await this.http(`${this.base}/api/pos/device/unpair`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ supervisorId }) }) }
    catch { return { ok: false, message: 'Sin conexión: desemparejar requiere internet.' } }
    if (!res.ok) {
      const e = await res.json().catch(() => ({})) as { error?: { code?: string; message?: string } }
      if (e.error?.code === 'revoked' || e.error?.code === 'unpaired') { await this.wipe(); return { ok: true } }
      return { ok: false, message: e.error?.message ?? 'No se pudo desemparejar la caja.' }
    }
    await this.wipe()
    return { ok: true }
  }

  /**
   * Revocación: borra la réplica, clientes, historial y credencial. Los eventos
   * pendientes se conservan cifrados para que un supervisor los exporte.
   */
  async wipe(): Promise<void> {
    const keep = await this.store.get<Sealed>('queue')
    const operators = this.replica?.operators ?? []
    const dk = await this.store.get<CryptoKey>('deviceKey')
    await this.store.clear()
    if (dk) await this.store.set('deviceKey', dk)
    if (keep && this.queueCache.length) { await this.store.set('queue', keep); await this.store.set('revokedOperators', operators) }
    this.device = null; this.token = null; this.replica = null; this.session = null; this.history = []; this.tabs = {}; this.movements = []
  }

  /** Exporta los eventos pendientes (tras revocación) para entregarlos a la tienda. */
  exportPending(): string { return JSON.stringify({ exportedAt: new Date().toISOString(), device: this.device, events: this.queueCache }, null, 2) }

  /** Tras exportar (equipo revocado): descarta la cola para poder emparejar de nuevo. */
  async discardPending(): Promise<void> { this.queueCache = []; await this.store.del('queue'); await this.store.del('revokedOperators') }

  // ── Numeración y caja ─────────────────────────────────────────────────────
  async nextTicket(): Promise<string> {
    if (!this.device) throw new Error('Caja sin emparejar')
    const seq = ((await this.store.get<number>('ticketSeq')) ?? 0) + 1
    await this.store.set('ticketSeq', seq)
    return ticketNumber(this.device.prefix, seq)
  }

  async setSession(s: CashSession | null) { this.session = s; if (s) await this.store.set('session', s); else await this.store.del('session') }
  async addHistory(s: LocalSale) { this.history = [s, ...this.history].slice(0, 500); await this.store.set('history', this.history) }
  async markReturned(eventId: string, amount: number) { this.history = this.history.map((h) => (h.eventId === eventId ? { ...h, returned: h.returned + amount } : h)); await this.store.set('history', this.history) }
  async saveTabs(t: Record<string, Tab>) { this.tabs = t; await this.store.set('tabs', t) }
  async addMovement(m: CashMove) { this.movements = [m, ...this.movements].slice(0, 500); await this.store.set('movements', this.movements) }

  /** Llamada autenticada a la API de la caja (cocina, búsqueda de ventas en línea). */
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    return this.http(`${this.base}${path}`, { ...init, headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) } })
  }

  /** HU-492 · idioma elegido en este equipo (null = el de la tienda). */
  /** HU-497 · ¿mostrar imágenes en el catálogo? (por equipo; null = automático: con sala sí). */
  async showImages(): Promise<boolean> {
    const v = await this.store.get<boolean>('showImages')
    return typeof v === 'boolean' ? v : !!this.replica?.config.dineIn
  }
  async setShowImages(v: boolean): Promise<void> { await this.store.set('showImages', v) }

  async deviceLocale(): Promise<string | null> { return (await this.store.get<string>('locale')) ?? null }
  async setDeviceLocale(locale: string | null): Promise<void> { if (locale) await this.store.set('locale', locale); else await this.store.del('locale') }

  /** Operadores guardados tras una revocación (para autorizar la exportación). */
  async revokedOperators(): Promise<PosOperator[]> { return (await this.store.get<PosOperator[]>('revokedOperators')) ?? [] }

  // ── Clientes cifrados (HU-429) ────────────────────────────────────────────
  private async storeCustomers(keys: DataKeys, list: PosCustomer[], months: number) {
    const local = (await this.store.get<StoredCustomer[]>('customers')) ?? []
    const created = local.filter((c) => c.id.startsWith('local:'))
    const cutoff = Date.now() - months * 30 * 86400_000
    const rows: StoredCustomer[] = []
    for (const c of list) rows.push(await this.sealCustomer(keys, c))
    for (const c of created) if (Date.parse(c.updatedAt) > cutoff && !rows.some((r) => r.idxDoc && r.idxDoc === c.idxDoc)) rows.push(c)
    await this.store.set('customers', rows)
  }

  private async sealCustomer(keys: DataKeys, c: PosCustomer, id = c.id): Promise<StoredCustomer> {
    return {
      id, idxDoc: c.documentNumber ? await blindIndex(keys.index, c.documentNumber) : null, idxPhone: c.phone ? await blindIndex(keys.index, c.phone) : null,
      blob: await sealJson(keys.aes, c), updatedAt: new Date().toISOString(),
    }
  }

  /** Búsqueda exacta por documento o teléfono (índice ciego), o por nombre (en memoria). */
  async searchCustomers(keys: DataKeys, query: string, limit = 20): Promise<PosCustomer[]> {
    const rows = (await this.store.get<StoredCustomer[]>('customers')) ?? []
    const q = query.trim()
    if (!q) return []
    if (/^[\d\s+\-]{5,}$/.test(q) || /^[A-Za-z]{0,3}\d{4,}$/.test(q)) {
      const idx = await blindIndex(keys.index, q)
      const hits = rows.filter((r) => r.idxDoc === idx || r.idxPhone === idx)
      return Promise.all(hits.slice(0, limit).map(async (h) => ({ ...(await openJson<PosCustomer>(keys.aes, h.blob)), id: h.id })))
    }
    const terms = q.toLowerCase().split(/\s+/)
    const out: PosCustomer[] = []
    for (const r of rows) {
      const c = { ...(await openJson<PosCustomer>(keys.aes, r.blob)), id: r.id }
      if (terms.every((t) => (c.name ?? '').toLowerCase().includes(t))) out.push(c)
      if (out.length >= limit) break
    }
    return out
  }

  /** Alta sin conexión: evento + registro local cifrado (id temporal = eventId). */
  async createCustomer(keys: DataKeys, data: { name: string; documentType: string; documentNumber: string; email?: string | null; phone?: string | null; operatorId: number }): Promise<PosCustomer> {
    const eventId = uuid()
    const consentAt = new Date().toISOString()
    await this.enqueue('customer_create', { ...data, consentAt }, eventId)
    const customer: PosCustomer = { id: eventId, name: data.name, documentType: data.documentType, documentNumber: data.documentNumber, email: data.email ?? null, phone: data.phone ?? null, storeCredit: 0, points: 0 }
    const rows = (await this.store.get<StoredCustomer[]>('customers')) ?? []
    rows.unshift(await this.sealCustomer(keys, customer, `local:${eventId}`))
    await this.store.set('customers', rows)
    return customer
  }

  private async remapCustomer(eventId: string, serverId: string) {
    const rows = (await this.store.get<StoredCustomer[]>('customers')) ?? []
    let changed = false
    for (const r of rows) if (r.id === `local:${eventId}`) { r.id = serverId; changed = true }
    if (changed) await this.store.set('customers', rows)
  }

  /** HU-457 · Ajusta la deuda del cliente en la réplica cifrada (venta a crédito, abono). */
  async adjustCustomerDebt(keys: DataKeys, id: string, delta: number): Promise<void> {
    const rows = (await this.store.get<StoredCustomer[]>('customers')) ?? []
    const i = rows.findIndex((r) => r.id === id || r.id === `local:${id}`)
    if (i < 0) return
    const c = await openJson<PosCustomer>(keys.aes, rows[i].blob)
    rows[i] = { ...rows[i], blob: await sealJson(keys.aes, { ...c, debt: Math.max(0, (c.debt ?? 0) + delta) }), updatedAt: new Date().toISOString() }
    await this.store.set('customers', rows)
  }

  /** Ids de clientes: los locales viajan con su eventId (el servidor lo resuelve). */
  static customerRef(id: string | null | undefined) { return id ? id.replace(/^local:/, '') : null }
}
