/**
 * ADR-014 · Contexto de IA para las funciones del panel (IA-01 en adelante).
 * Un solo lugar decide ambiente, proveedor, cupo por plan, límite por usuario y
 * registro, para que todas las funciones pasen por los mismos controles.
 */
import { aiProviderFromEnv, createDbAIQuota, logAIEvent, type AIContext, type AIEnvironment } from '@merkiai/database'
import { getAdminDb } from './admin-db'
import { getTenantEntitlements, resolveLimit, LIMITS } from './entitlements'
import { rateLimit } from './rate-limit'

/** Generaciones por usuario por minuto (HU-474 AC-1). */
export const AI_USER_RATE = { limit: 10, windowMs: 60_000 }

export function aiEnvironment(env: NodeJS.ProcessEnv = process.env): AIEnvironment {
  if (env.VERCEL_ENV === 'production') return 'production'
  if (env.VERCEL_ENV === 'preview') return 'staging'
  return 'development'
}

/** ¿Hay IA configurada en este ambiente? (para mostrar u ocultar los botones). */
export function aiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env.AI_ANTHROPIC_API_KEY
}

export type AIPlanCheck = { ok: true; monthlyLimit: number | null } | { ok: false }

/** Cupo mensual del plan: 0 = el plan no incluye IA. Sin control plane: sin tope (dev). */
export async function aiPlanLimit(tenantId: string): Promise<AIPlanCheck> {
  const { entitlements } = await getTenantEntitlements(tenantId)
  const limit = entitlements ? resolveLimit(entitlements, LIMITS.AI_GENERATIONS_MONTH) : null
  return limit === 0 ? { ok: false } : { ok: true, monthlyLimit: limit }
}

export function buildAIContext(tenantId: string, userKey: string, monthlyLimit: number | null): AIContext {
  return {
    tenantId,
    provider: aiProviderFromEnv(process.env),
    environment: aiEnvironment(),
    quota: createDbAIQuota(getAdminDb(tenantId), monthlyLimit),
    rateLimit: async () => rateLimit(`ai:${tenantId}:${userKey}`, AI_USER_RATE).ok,
    log: logAIEvent,
  }
}
