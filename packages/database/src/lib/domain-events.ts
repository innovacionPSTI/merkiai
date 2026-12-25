/**
 * E2 · HU-196 · Eventos de dominio con outbox (migración e17/127).
 *
 * - Publicación confiable: los triggers de la base escriben el evento en
 *   `domain_events` en la MISMA transacción que el cambio (pedidos, productos).
 *   Desde la app, `publishDomainEvent` usa la misma función SQL.
 * - Despacho: `dispatchDomainEvents` toma eventos vencidos (lease con SKIP
 *   LOCKED), los entrega a cada consumidor suscrito y registra la entrega por
 *   (evento, consumidor): un consumidor que ya lo procesó no lo repite
 *   (idempotencia) y uno que falla se reintenta con backoff sin repetir a los
 *   que ya respondieron.
 * - Costura de servicio: el despachador habla con un `EventTransport`; hoy es
 *   la tabla outbox, mañana puede ser SQS/PubSub/Kafka sin cambiar productores
 *   ni consumidores.
 * - Multi-tenant: cada evento lleva `tenant_id`; el despacho es por tienda y el
 *   consumidor recibe el contexto (tenant y correlación, HU-198/199).
 */
import type { Db } from '../client'
import { validateEventPayload } from './event-contracts'
import { safeLog, withLogContext } from './redact'
import { withSpan } from './tracing'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface DomainEvent {
  id: number
  tenant_id: string
  type: string
  aggregate_type: string
  aggregate_id: string
  payload: Record<string, unknown>
  correlation_id: string | null
  attempts: number
  created_at: string
}

export interface ConsumerContext { tenantId: string; correlationId: string | null }

export interface DomainEventConsumer {
  /** Nombre estable (se usa para la idempotencia por consumidor). */
  name: string
  /** Tipos que atiende (`order.paid`) o prefijos con comodín (`order.*`). */
  handles: string[]
  handle(event: DomainEvent, ctx: ConsumerContext): Promise<void>
}

export interface EventTransport {
  claim(tenantId: string, limit: number): Promise<DomainEvent[]>
  delivered(eventId: number): Promise<Set<string>>
  recordDelivery(e: DomainEvent, consumer: string, ok: boolean, error?: string): Promise<void>
  complete(e: DomainEvent): Promise<void>
  retry(e: DomainEvent, attempts: number, at: Date, error: string): Promise<void>
  dead(e: DomainEvent, attempts: number, error: string): Promise<void>
}

/** Esperas entre intentos: 1 min, 5 min, 30 min, 2 h, 12 h; al sexto fallo, «dead». */
export const DOMAIN_EVENT_BACKOFF_MS = [60_000, 300_000, 1_800_000, 7_200_000, 43_200_000]

/** Próximo intento tras `attempts` fallos (null = no reintentar más). PURA. */
export function nextEventAttempt(attempts: number, now: Date): Date | null {
  const wait = DOMAIN_EVENT_BACKOFF_MS[attempts - 1]
  return wait == null ? null : new Date(now.getTime() + wait)
}

/** ¿El consumidor atiende este tipo? Admite `*` y `prefijo.*`. PURA. */
export function consumerHandles(c: Pick<DomainEventConsumer, 'handles'>, type: string): boolean {
  return c.handles.some((h) => h === '*' || h === type || (h.endsWith('.*') && type.startsWith(h.slice(0, -1))))
}

export interface DispatchResult { claimed: number; done: number; retried: number; dead: number; deliveries: number }

/**
 * Entrega los eventos vencidos de una tienda a sus consumidores. Un evento
 * queda «done» cuando todos sus consumidores respondieron; si alguno falla se
 * reintenta solo ese (los demás ya quedaron registrados).
 */
export async function dispatchDomainEvents(transport: EventTransport, tenantId: string, consumers: DomainEventConsumer[], opts: { limit?: number; now?: () => Date } = {}): Promise<DispatchResult> {
  const now = opts.now ?? (() => new Date())
  const events = await transport.claim(tenantId, opts.limit ?? 50)
  const out: DispatchResult = { claimed: events.length, done: 0, retried: 0, dead: 0, deliveries: 0 }
  for (const ev of events) {
    // HU-195 AC-2 · un evento que no cumple su contrato no llega a los consumidores.
    const contract = validateEventPayload(ev.type, ev.payload)
    if (!contract.ok) {
      const msg = `contrato ${ev.type}: ${contract.error}`.slice(0, 500)
      await transport.dead(ev, ev.attempts + 1, msg); out.dead++
      safeLog('error', 'domain-events', `evento ${ev.type} #${ev.id} rechazado por contrato`, { tenantId: ev.tenant_id, error: contract.error })
      continue
    }
    const already = await transport.delivered(ev.id)
    const errors: string[] = []
    for (const c of consumers) {
      if (!consumerHandles(c, ev.type) || already.has(c.name)) continue
      try {
        // HU-199 · los logs del consumidor llevan la tienda y la correlación del evento.
        // HU-199 F2 · cada entrega es un span (consumidor) dentro de la traza del despacho.
        await withLogContext({ tenantId: ev.tenant_id, correlationId: ev.correlation_id ?? `evt-${ev.id}`, domain: c.name }, () =>
          withSpan(`event ${ev.type} → ${c.name}`, { 'merkiai.event_id': ev.id, 'merkiai.event_type': ev.type, 'merkiai.consumer': c.name, 'merkiai.tenant_id': ev.tenant_id, 'merkiai.attempt': ev.attempts + 1 },
            () => c.handle(ev, { tenantId: ev.tenant_id, correlationId: ev.correlation_id }), { kind: 'consumer' }))
        await transport.recordDelivery(ev, c.name, true)
        out.deliveries++
      } catch (e) {
        const msg = `${c.name}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500)
        errors.push(msg)
        await transport.recordDelivery(ev, c.name, false, msg).catch(() => undefined)
      }
    }
    if (!errors.length) { await transport.complete(ev); out.done++; continue }
    const attempts = ev.attempts + 1
    const at = nextEventAttempt(attempts, now())
    if (at) { await transport.retry(ev, attempts, at, errors.join(' | ')); out.retried++ }
    else {
      await transport.dead(ev, attempts, errors.join(' | ')); out.dead++
      safeLog('error', 'domain-events', `evento ${ev.type} #${ev.id} sin entregar tras ${attempts} intentos`, { tenantId: ev.tenant_id, correlationId: ev.correlation_id, errors })
    }
  }
  return out
}

/** Transporte sobre la tabla outbox (e17/127). */
export function outboxTransport(db: Db): EventTransport {
  return {
    async claim(tenantId, limit) {
      const { data, error } = await t(db).rpc('claim_domain_events', { p_tenant: tenantId, p_limit: limit, p_lease_seconds: 120 })
      if (error) throw new Error(error.message)
      return ((data ?? []) as DomainEvent[]).map((e) => ({ ...e, payload: (e.payload ?? {}) as Record<string, unknown> }))
    },
    async delivered(eventId) {
      const { data } = await t(db).from('domain_event_deliveries').select('consumer').eq('event_id', eventId).eq('status', 'done')
      return new Set(((data ?? []) as Array<{ consumer: string }>).map((r) => r.consumer))
    },
    async recordDelivery(e, consumer, ok, error) {
      const { data: prev } = await t(db).from('domain_event_deliveries').select('attempts').eq('event_id', e.id).eq('consumer', consumer).maybeSingle()
      await t(db).from('domain_event_deliveries').upsert({
        tenant_id: e.tenant_id, event_id: e.id, consumer, status: ok ? 'done' : 'failed',
        attempts: ((prev as { attempts?: number } | null)?.attempts ?? 0) + 1, last_error: ok ? null : (error ?? null), updated_at: new Date().toISOString(),
      }, { onConflict: 'event_id,consumer' })
    },
    async complete(e) {
      await t(db).from('domain_events').update({ status: 'done', processed_at: new Date().toISOString(), locked_until: null, last_error: null }).eq('id', e.id)
    },
    async retry(e, attempts, at, error) {
      await t(db).from('domain_events').update({ status: 'pending', attempts, next_attempt_at: at.toISOString(), locked_until: null, last_error: error }).eq('id', e.id)
    },
    async dead(e, attempts, error) {
      await t(db).from('domain_events').update({ status: 'dead', attempts, locked_until: null, last_error: error, processed_at: new Date().toISOString() }).eq('id', e.id)
    },
  }
}

/** Publica un evento desde la app (mismo SQL que los triggers). */
export async function publishDomainEvent(db: Db, e: { tenantId: string; type: string; aggregateType: string; aggregateId: string; payload?: Record<string, unknown> }): Promise<void> {
  const contract = validateEventPayload(e.type, e.payload ?? {})
  if (!contract.ok) throw new Error(`Contrato de ${e.type}: ${contract.error}`)
  const { error } = await t(db).rpc('publish_domain_event', { p_tenant: e.tenantId, p_type: e.type, p_aggregate_type: e.aggregateType, p_aggregate_id: e.aggregateId, p_payload: e.payload ?? {} })
  if (error) throw new Error(error.message)
}

/** Tiendas con eventos por despachar (sin la migración 127: ninguna). */
export async function listTenantsWithDueDomainEvents(db: Db): Promise<string[]> {
  const { data, error } = await t(db).rpc('tenants_with_due_domain_events', { p_limit: 200 })
  if (error) return []
  return ((data ?? []) as Array<{ tenant_id: string }>).map((r) => r.tenant_id)
}
