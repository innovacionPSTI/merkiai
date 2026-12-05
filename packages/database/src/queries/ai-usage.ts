/**
 * HU-474 / HU-225 · Cupo mensual de IA por tienda (RPC atómicas de e17/98).
 * `createDbAIQuota(db, limit)` implementa `AIQuota` para la tubería de IA.
 * Fail-closed: si la RPC falla (p. ej. sin migración), la reserva es `unavailable`.
 */
import type { Db } from '../client'
import type { AIQuota } from '../providers/ai/pipeline'
import type { AITask, Usage } from '../providers/ai/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rpc = (db: Db) => db as any

export function createDbAIQuota(db: Db, monthlyLimit: number | null): AIQuota {
  return {
    async reserve(task: AITask) {
      const { data, error } = await rpc(db).rpc('ai_usage_reserve', { p_task: task, p_limit: monthlyLimit })
      if (error) return 'unavailable'
      return data === true ? 'ok' : 'exhausted'
    },
    async record(_task: AITask, usage: Usage) {
      await rpc(db).rpc('ai_usage_add_tokens', { p_input: usage.inputTokens, p_output: usage.outputTokens })
    },
  }
}

export interface AIUsageMonth {
  month: string
  generations: number
  inputTokens: number
  outputTokens: number
  byTask: Record<string, number>
}

/** Consumo del mes en curso (o null). Para mostrar el cupo en el panel. */
export async function getAIUsageThisMonth(db: Db, tenantId: string, now: Date = new Date()): Promise<AIUsageMonth | null> {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10)
  const { data, error } = await rpc(db).from('ai_usage').select('*').eq('tenant_id', tenantId).eq('month', month).maybeSingle()
  if (error || !data) return null
  return { month: data.month, generations: data.generations, inputTokens: Number(data.input_tokens), outputTokens: Number(data.output_tokens), byTask: data.by_task ?? {} }
}
