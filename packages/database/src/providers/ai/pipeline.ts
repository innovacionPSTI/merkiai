/**
 * HU-135 · Tubería única de IA (ADR-014 §2.1).
 *
 *   entrada → guardrails (HU-471) → límites y cupo (HU-474) → proveedor
 *           → validación y saneamiento de salida (HU-222) → registro (HU-477)
 *
 * Fail-safe: cualquier falla devuelve `{ ok: false, reason }` y la función que la
 * usa sigue sin IA (edición manual, búsqueda por texto…). Nunca lanza.
 */
import { detectInjection, estimateTokens, INJECTION_BLOCK_SCORE, pseudonymize, SYSTEM_GUARD, wrapUntrusted, type InjectionSignal } from './guardrails'
import { modelFor, type ModelEntry } from './models'
import { sanitizePlainText, specToJsonSchema, validateOutput, type OutputResult, type OutputSpec } from './output'
import { AIProviderError, type AIProvider, type AITask, type Usage } from './types'
import { safeLog } from '../../lib/redact'

export type AIEnvironment = 'production' | 'staging' | 'development'

/** Cupo mensual por tienda (HU-474 / HU-225). */
export interface AIQuota {
  /** Reserva una generación. `exhausted` = sin cupo; `unavailable` = no se pudo verificar (bloquea: fail-closed). */
  reserve(task: AITask): Promise<'ok' | 'exhausted' | 'unavailable'>
  /** Suma los tokens consumidos (best-effort). */
  record?(task: AITask, usage: Usage): Promise<void>
}

export interface AIEvent {
  tenantId: string
  task: AITask
  model?: string
  outcome: 'ok' | AIFailure
  latencyMs: number
  usage?: Usage
  injectionScore?: number
  injectionSignals?: string[]
  droppedKeys?: string[]
  detail?: string
}

export interface AIContext {
  tenantId: string
  /** null = la plataforma no tiene IA configurada en este ambiente. */
  provider: AIProvider | null
  environment: AIEnvironment
  quota: AIQuota
  /** Límite de frecuencia por usuario/IP (HU-474); `false` = rechazado. */
  rateLimit?: () => Promise<boolean>
  /** Registro estructurado (sin datos personales; HU-477). */
  log?: (e: AIEvent) => void
  now?: () => number
}

export interface UntrustedInput {
  label: string
  text: string
  /** `pseudonymize` (por defecto) reemplaza datos personales antes de enviarlos. */
  pii?: 'pseudonymize' | 'keep'
}

export interface AITaskInput<T> {
  task: AITask
  /** Instrucciones de la tarea (código de Merkiai, confiables). */
  instructions: string
  /** Datos no confiables (atributos, textos del usuario, contenido recuperado). */
  data: UntrustedInput[]
  /** Salida estructurada (HU-222). Sin ella se devuelve texto plano saneado. */
  output?: { name: string; description: string; spec: OutputSpec }
  /** Validador alternativo (p. ej. `validateBlockOutput`). */
  validate?: (raw: unknown) => OutputResult<T>
}

export type AIFailure =
  | 'disabled' | 'not_approved' | 'rate_limited' | 'blocked_input' | 'too_large'
  | 'quota_exhausted' | 'quota_unavailable' | 'circuit_open' | 'provider_error' | 'invalid_output'

export type AITaskResult<T> =
  | { ok: true; data?: T; text?: string; model: string; usage: Usage }
  | { ok: false; reason: AIFailure; detail?: string }

// ── Corte automático por fallas del proveedor (HU-474 AC-3) ───────────────────
const FAILS_TO_OPEN = 5
const WINDOW_MS = 60_000
const OPEN_MS = 120_000
const breakers = new Map<string, { fails: number[]; openUntil: number }>()

function breakerKey(m: ModelEntry) { return `${m.provider}:${m.model}` }
function isOpen(m: ModelEntry, now: number) { return (breakers.get(breakerKey(m))?.openUntil ?? 0) > now }
function noteFailure(m: ModelEntry, now: number) {
  const b = breakers.get(breakerKey(m)) ?? { fails: [], openUntil: 0 }
  b.fails = [...b.fails.filter((t) => now - t < WINDOW_MS), now]
  if (b.fails.length >= FAILS_TO_OPEN) { b.openUntil = now + OPEN_MS; b.fails = [] }
  breakers.set(breakerKey(m), b)
}
function noteSuccess(m: ModelEntry) { breakers.delete(breakerKey(m)) }
/** Solo pruebas. */
export function resetAIBreakers() { breakers.clear() }

const TEXT_MAX = 8_000

export async function runAITask<T = Record<string, unknown>>(ctx: AIContext, input: AITaskInput<T>): Promise<AITaskResult<T>> {
  const now = ctx.now ?? Date.now
  const started = now()
  const entry = modelFor(input.task)
  const finish = (r: AITaskResult<T>, extra: Partial<AIEvent> = {}): AITaskResult<T> => {
    try {
      ctx.log?.({ tenantId: ctx.tenantId, task: input.task, model: entry?.model, outcome: 'reason' in r ? r.reason : 'ok', latencyMs: now() - started, ...('reason' in r ? { detail: r.detail } : { usage: r.usage }), ...extra })
    } catch { /* registrar nunca rompe */ }
    return r
  }

  // 1) Disponibilidad y aprobación del modelo (HU-475).
  if (!ctx.provider || !entry) return finish({ ok: false, reason: 'disabled' })
  if (ctx.environment === 'production' && !entry.approved) return finish({ ok: false, reason: 'not_approved' })
  if (isOpen(entry, now())) return finish({ ok: false, reason: 'circuit_open' })
  if (ctx.rateLimit && !(await ctx.rateLimit().catch(() => false))) return finish({ ok: false, reason: 'rate_limited' })

  // 2) Guardrails de entrada (HU-471).
  let injectionScore = 0
  const injectionSignals: InjectionSignal[] = []
  const blocks: string[] = []
  for (const d of input.data) {
    const det = detectInjection(d.text)
    injectionScore += det.score
    injectionSignals.push(...det.signals)
    const text = d.pii === 'keep' ? d.text : pseudonymize(d.text).text
    blocks.push(wrapUntrusted(d.label, text))
  }
  const guardInfo = { injectionScore, injectionSignals: injectionSignals.map((s) => s.rule) }
  if (injectionScore >= INJECTION_BLOCK_SCORE) return finish({ ok: false, reason: 'blocked_input', detail: 'posible inyección de instrucciones' }, guardInfo)

  const system = `${SYSTEM_GUARD}\n\n${input.instructions}`
  const userContent = blocks.join('\n\n')
  // 3) Tamaño (HU-474).
  if (estimateTokens(system) + estimateTokens(userContent) > entry.maxInputTokens) {
    return finish({ ok: false, reason: 'too_large' }, guardInfo)
  }

  // 4) Cupo mensual (HU-474/225): fail-closed si no se puede verificar.
  const q = await ctx.quota.reserve(input.task).catch(() => 'unavailable' as const)
  if (q === 'exhausted') return finish({ ok: false, reason: 'quota_exhausted' }, guardInfo)
  if (q === 'unavailable') return finish({ ok: false, reason: 'quota_unavailable' }, guardInfo)

  // 5) Proveedor.
  let res
  try {
    res = await ctx.provider.generate({
      model: entry.model,
      system,
      messages: [{ role: 'user', content: userContent }],
      maxOutputTokens: entry.maxOutputTokens,
      temperature: entry.temperature,
      timeoutMs: entry.timeoutMs,
      ...(input.output ? { output: { name: input.output.name, description: input.output.description, schema: specToJsonSchema(input.output.spec) } } : {}),
    })
    noteSuccess(entry)
  } catch (e) {
    const code = e instanceof AIProviderError ? e.code : 'unavailable'
    if (code === 'unavailable' || code === 'timeout' || code === 'rate_limited') noteFailure(entry, now())
    return finish({ ok: false, reason: code === 'invalid_output' ? 'invalid_output' : 'provider_error', detail: code }, guardInfo)
  }
  await ctx.quota.record?.(input.task, res.usage).catch(() => undefined)

  // 6) Validación y saneamiento de salida (HU-222), fail-closed.
  if (input.output || input.validate) {
    const v = input.validate ? input.validate(res.data) : validateOutput<T>(input.output!.spec, res.data)
    if ('errors' in v) return finish({ ok: false, reason: 'invalid_output', detail: v.errors.slice(0, 5).join('; ') }, guardInfo)
    return finish({ ok: true, data: v.value, model: entry.model, usage: res.usage }, { ...guardInfo, droppedKeys: v.dropped })
  }
  const text = sanitizePlainText(res.text ?? '').slice(0, TEXT_MAX)
  return finish({ ok: true, text, model: entry.model, usage: res.usage }, guardInfo)
}

/** Registro estándar (HU-477 base): JSON redactado; `warn` para cualquier falla o señal de inyección. */
export function logAIEvent(e: AIEvent): void {
  safeLog(e.outcome === 'ok' && !e.injectionScore ? 'info' : 'warn', 'ai', `ai.${e.task}.${e.outcome}`, e)
}
