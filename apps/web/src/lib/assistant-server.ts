/**
 * HU-138a · Disponibilidad y contexto del asistente de compra en el sitio.
 * Activo solo si: hay IA en el ambiente, la tienda no apagó la IA, activó el
 * asistente (e17/102) y su plan incluye generaciones de IA.
 */
import {
  aiProviderFromEnv, createDbAIQuota, logAIEvent, insertAIEvent, listRecentAIEvents, assessAIAbuse,
  safeLog, AI_ABUSE_RULES, type AIContext, type AIEnvironment, type Db, type StoreConfig,
} from '@merkiai/database'
import { resolveLimit, LIMITS, type PlanEntitlements } from '@merkiai/tenancy'

export function aiEnvironment(env: NodeJS.ProcessEnv = process.env): AIEnvironment {
  if (env.VERCEL_ENV === 'production') return 'production'
  if (env.VERCEL_ENV === 'preview') return 'staging'
  return 'development'
}

/** ¿Se muestra/atiende el asistente? (PURO salvo el entorno). */
export function assistantEnabled(config: Pick<StoreConfig, 'ai_enabled' | 'assistant_enabled'> | null | undefined, entitlements: PlanEntitlements | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env.AI_ANTHROPIC_API_KEY) return false
  if (!config || config.ai_enabled === false || config.assistant_enabled !== true) return false
  const limit = entitlements ? resolveLimit(entitlements, LIMITS.AI_GENERATIONS_MONTH) : null
  return limit !== 0
}

export function monthlyAILimit(entitlements: PlanEntitlements | null | undefined): number | null {
  return entitlements ? resolveLimit(entitlements, LIMITS.AI_GENERATIONS_MONTH) : null
}

const blocked = new Map<string, number>()
export const ASSISTANT_BLOCK_MS = 15 * 60_000

export function actorBlocked(key: string, now = Date.now()): boolean {
  const until = blocked.get(key)
  if (!until) return false
  if (until <= now) { blocked.delete(key); return false }
  return true
}

/** Contexto de IA del comprador: registro persistente + respuesta a abuso por actor (HU-477). */
export function buildBuyerAIContext(db: Db, tenantId: string, actorHash: string, monthlyLimit: number | null): AIContext {
  return {
    tenantId,
    provider: aiProviderFromEnv(process.env),
    environment: aiEnvironment(),
    quota: createDbAIQuota(db, monthlyLimit),
    log: (e) => {
      logAIEvent(e)
      void (async () => {
        await insertAIEvent(db, e, actorHash)
        const recent = await listRecentAIEvents(db, tenantId, { actorHash, sinceMs: AI_ABUSE_RULES.windowMs, limit: AI_ABUSE_RULES.volume + 5 })
        const reason = assessAIAbuse(recent)
        const key = `${tenantId}:${actorHash}`
        if (reason && !actorBlocked(key)) {
          blocked.set(key, Date.now() + ASSISTANT_BLOCK_MS)
          safeLog('error', 'ai', `ai.abuse.${reason}`, { tenantId, actor: actorHash, task: e.task })
        }
      })().catch(() => undefined)
    },
  }
}

/** Solo pruebas. */
export function __resetAssistantBlocks() { blocked.clear() }
