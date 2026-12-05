/**
 * HU-477 · Trazabilidad y detección de abuso de IA (migración e17/100).
 *
 * - `insertAIEvent`: persiste cada interacción SIN texto ni datos personales; el
 *   actor va como huella (no se puede revertir a su correo). Nunca lanza.
 * - `assessAIAbuse`: reglas puras sobre los eventos recientes de un actor.
 * - `aiEnabledForTenant`: interruptor de la tienda (AC-4); ausente = activa.
 */
import { createHash } from 'crypto'
import type { Db } from '../client'
import type { AIEvent } from '../providers/ai/pipeline'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/** Huella estable del actor dentro de la tienda (no reversible, no cruza tiendas). */
export function aiActorHash(tenantId: string, actor: string): string {
  return createHash('sha256').update(`${tenantId}:${actor.trim().toLowerCase()}`).digest('hex').slice(0, 24)
}

export async function insertAIEvent(db: Db, e: AIEvent, actorHash?: string | null): Promise<void> {
  try {
    await t(db).from('ai_events').insert({
      tenant_id: e.tenantId,
      task: e.task,
      model: e.model ?? null,
      outcome: e.outcome,
      latency_ms: Math.max(0, Math.round(e.latencyMs)),
      input_tokens: e.usage?.inputTokens ?? 0,
      output_tokens: e.usage?.outputTokens ?? 0,
      injection_score: e.injectionScore ?? 0,
      injection_signals: (e.injectionSignals ?? []).slice(0, 20),
      actor_hash: actorHash ?? null,
    })
  } catch {
    /* registrar nunca rompe */
  }
}

export interface AIEventRow {
  task: string
  model: string | null
  outcome: string
  latency_ms: number
  input_tokens: number
  output_tokens: number
  injection_score: number
  injection_signals: string[]
  actor_hash: string | null
  created_at: string
}

export async function listRecentAIEvents(db: Db, tenantId: string, opts: { sinceMs?: number; actorHash?: string; limit?: number; now?: number } = {}): Promise<AIEventRow[]> {
  const since = new Date((opts.now ?? Date.now()) - (opts.sinceMs ?? 24 * 3600_000)).toISOString()
  let q = t(db).from('ai_events').select('task, model, outcome, latency_ms, input_tokens, output_tokens, injection_score, injection_signals, actor_hash, created_at')
    .eq('tenant_id', tenantId).gte('created_at', since).order('created_at', { ascending: false }).limit(opts.limit ?? 200)
  if (opts.actorHash) q = q.eq('actor_hash', opts.actorHash)
  const { data, error } = await q
  return error ? [] : ((data ?? []) as AIEventRow[])
}

export const AI_ABUSE_RULES = {
  /** Bloqueos por posible inyección del mismo actor en la ventana. */
  injectionRepeated: 3,
  /** Señales de intento de acceso a otras tiendas en la ventana. */
  crossTenant: 1,
  /** Peticiones del mismo actor en la ventana (uso anómalo). */
  volume: 40,
  windowMs: 10 * 60_000,
}

export type AIAbuseReason = 'injection_repeated' | 'cross_tenant' | 'volume'

/** Reglas de abuso sobre los eventos recientes de UN actor. PURO. */
export function assessAIAbuse(events: Pick<AIEventRow, 'outcome' | 'injection_signals' | 'created_at'>[], now = Date.now(), rules = AI_ABUSE_RULES): AIAbuseReason | null {
  const recent = events.filter((e) => now - new Date(e.created_at).getTime() <= rules.windowMs)
  if (recent.filter((e) => (e.injection_signals ?? []).includes('cross_tenant')).length >= rules.crossTenant) return 'cross_tenant'
  if (recent.filter((e) => e.outcome === 'blocked_input').length >= rules.injectionRepeated) return 'injection_repeated'
  if (recent.length >= rules.volume) return 'volume'
  return null
}

export interface AIUsageSummary { total: number; ok: number; blocked: number; failed: number; inputTokens: number; outputTokens: number; byTask: Record<string, number>; avgLatencyMs: number }

/** Resumen para el panel. PURO. */
export function summarizeAIEvents(rows: AIEventRow[]): AIUsageSummary {
  const s: AIUsageSummary = { total: rows.length, ok: 0, blocked: 0, failed: 0, inputTokens: 0, outputTokens: 0, byTask: {}, avgLatencyMs: 0 }
  let lat = 0
  for (const r of rows) {
    if (r.outcome === 'ok') s.ok++
    else if (r.outcome === 'blocked_input') s.blocked++
    else s.failed++
    s.inputTokens += r.input_tokens; s.outputTokens += r.output_tokens
    s.byTask[r.task] = (s.byTask[r.task] ?? 0) + 1
    lat += r.latency_ms
  }
  s.avgLatencyMs = rows.length ? Math.round(lat / rows.length) : 0
  return s
}

/** Interruptor de IA de la tienda (AC-4). Ausente o error → activa (no rompe tiendas sin migración). */
export async function aiEnabledForTenant(db: Db, tenantId: string): Promise<boolean> {
  try {
    const { data, error } = await t(db).from('store_config').select('ai_enabled').eq('tenant_id', tenantId).maybeSingle()
    if (error || !data) return true
    return data.ai_enabled !== false
  } catch {
    return true
  }
}
