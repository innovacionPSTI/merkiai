/**
 * ADR-014 · Contexto de IA para las funciones del panel (IA-01 en adelante).
 * Un solo lugar decide ambiente, proveedor, cupo por plan, interruptor de la
 * tienda, límite por usuario, registro y detección de abuso (HU-477), para que
 * todas las funciones pasen por los mismos controles.
 */
import { after } from 'next/server'
import {
  aiProviderFromEnv, createDbAIQuota, logAIEvent, insertAIEvent, aiActorHash, listRecentAIEvents,
  assessAIAbuse, aiEnabledForTenant, logAudit, safeLog, AI_ABUSE_RULES,
  type AIContext, type AIEnvironment, type AIEvent, type AIAbuseReason,
} from '@merkiai/database'
import { getAdminDb } from './admin-db'
import { getTenantEntitlements, resolveLimit, LIMITS } from './entitlements'
import { rateLimit } from './rate-limit'

/** Generaciones por usuario por minuto (HU-474 AC-1). */
export const AI_USER_RATE = { limit: 10, windowMs: 60_000 }
/** Bloqueo temporal de un actor tras detectar abuso (HU-477 AC-2). */
export const AI_ABUSE_BLOCK_MS = 15 * 60_000

const blocked = new Map<string, number>()

export function aiEnvironment(env: NodeJS.ProcessEnv = process.env): AIEnvironment {
  if (env.VERCEL_ENV === 'production') return 'production'
  if (env.VERCEL_ENV === 'preview') return 'staging'
  return 'development'
}

/** ¿Hay IA configurada en este ambiente? (para mostrar u ocultar los botones). */
export function aiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env.AI_ANTHROPIC_API_KEY
}

/** IA disponible para la tienda: configurada en el ambiente y no apagada por la tienda. */
export async function aiAvailableForTenant(tenantId: string): Promise<boolean> {
  if (!aiConfigured()) return false
  return aiEnabledForTenant(getAdminDb(tenantId), tenantId)
}

export type AIPlanCheck = { ok: true; monthlyLimit: number | null } | { ok: false; reason: 'plan' | 'store_disabled' }

/** Plan (0 = no incluye IA; sin control plane: sin tope) + interruptor de la tienda. */
export async function aiPlanLimit(tenantId: string): Promise<AIPlanCheck> {
  if (!(await aiEnabledForTenant(getAdminDb(tenantId), tenantId))) return { ok: false, reason: 'store_disabled' }
  const { entitlements } = await getTenantEntitlements(tenantId)
  const limit = entitlements ? resolveLimit(entitlements, LIMITS.AI_GENERATIONS_MONTH) : null
  return limit === 0 ? { ok: false, reason: 'plan' } : { ok: true, monthlyLimit: limit }
}

function isBlocked(key: string, now = Date.now()): boolean {
  const until = blocked.get(key)
  if (!until) return false
  if (until <= now) { blocked.delete(key); return false }
  return true
}

/**
 * Persiste el evento y, si hay señales, evalúa abuso del actor: alerta (log de
 * error → monitoreo), auditoría de la tienda y bloqueo temporal del actor.
 */
export async function recordAIEvent(e: AIEvent, actor: { email: string; role?: string | null }, now = Date.now()): Promise<AIAbuseReason | null> {
  const db = getAdminDb(e.tenantId)
  const hash = aiActorHash(e.tenantId, actor.email)
  await insertAIEvent(db, e, hash)
  const recent = await listRecentAIEvents(db, e.tenantId, { actorHash: hash, sinceMs: AI_ABUSE_RULES.windowMs, limit: AI_ABUSE_RULES.volume + 5, now })
  const reason = assessAIAbuse(recent, now)
  if (!reason) return null
  const key = `${e.tenantId}:${hash}`
  if (!isBlocked(key, now)) {
    blocked.set(key, now + AI_ABUSE_BLOCK_MS)
    safeLog('error', 'ai', `ai.abuse.${reason}`, { tenantId: e.tenantId, actor: hash, task: e.task })
    await logAudit(db, {
      tenantId: e.tenantId, actorEmail: actor.email, actorRole: actor.role ?? null,
      action: 'ai.abuse', entity: 'ai', entityId: e.task,
      summary: `IA bloqueada 15 min para este usuario: ${reason}`,
      metadata: { reason, task: e.task },
    })
  }
  return reason
}

export function buildAIContext(tenantId: string, actor: { email: string; role?: string | null }, monthlyLimit: number | null): AIContext {
  const key = `${tenantId}:${aiActorHash(tenantId, actor.email)}`
  return {
    tenantId,
    provider: aiProviderFromEnv(process.env),
    environment: aiEnvironment(),
    quota: createDbAIQuota(getAdminDb(tenantId), monthlyLimit),
    rateLimit: async () => !isBlocked(key) && rateLimit(`ai:${key}`, AI_USER_RATE).ok,
    log: (e) => {
      logAIEvent(e)
      const job = () => recordAIEvent(e, actor).then(() => undefined).catch(() => undefined)
      try { after(job) } catch { void job() }
    },
  }
}

/** Solo pruebas. */
export function __resetAIBlocks() { blocked.clear() }
