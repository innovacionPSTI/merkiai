/**
 * HU-472 · Agencia mínima (OWASP LLM06 Excessive Agency · ATLAS compromiso de
 * herramientas del LLM).
 *
 *  - AC-1 Lista cerrada: cada caso de uso declara sus herramientas; cualquier otra
 *    se rechaza (`not_allowed`).
 *  - AC-2 Contexto amarrado: tienda, actor y rol los pone el SERVIDOR al crear el
 *    ejecutor; los argumentos los valida `parse` de cada herramienta (lo que no
 *    declara se descarta, nunca un `tenant_id` del modelo).
 *  - AC-3 Solo lectura por defecto: una herramienta de escritura exige
 *    `confirmedByHuman: true` (confirmación explícita en la interfaz, HU-138b).
 *  - AC-4 Límites: tope de llamadas por herramienta y por conversación.
 */
import type { Db } from '../../client'

export interface ToolContext {
  readonly tenantId: string
  readonly db: Db
  /** Huella del actor (comprador/sesión o usuario del panel). */
  readonly actor: string
  readonly role: 'buyer' | 'staff'
}

export interface ToolDef<A = unknown, R = unknown> {
  name: string
  description: string
  /** false = escribe datos: exige confirmación humana. */
  readOnly: boolean
  /** Máximo de llamadas por conversación. */
  maxCalls: number
  /** Valida y normaliza argumentos; null = inválidos. */
  parse(args: unknown): A | null
  run(ctx: ToolContext, args: A): Promise<R>
}

export type ToolCallResult<R = unknown> =
  | { ok: true; result: R }
  | { ok: false; reason: 'not_allowed' | 'bad_args' | 'limit' | 'needs_confirmation' | 'error' }

export class ToolExecutor {
  private readonly tools: Map<string, ToolDef>
  private readonly counts = new Map<string, number>()
  private total = 0

  constructor(
    readonly useCase: string,
    tools: ToolDef[],
    private readonly ctx: ToolContext,
    private readonly maxTotalCalls = 6,
  ) {
    this.tools = new Map(tools.map((t) => [t.name, t]))
  }

  allowedTools(): string[] {
    return [...this.tools.keys()]
  }

  async call<R = unknown>(name: string, args: unknown, opts: { confirmedByHuman?: boolean } = {}): Promise<ToolCallResult<R>> {
    const tool = this.tools.get(name)
    if (!tool) return { ok: false, reason: 'not_allowed' }
    if (!tool.readOnly && opts.confirmedByHuman !== true) return { ok: false, reason: 'needs_confirmation' }
    const used = this.counts.get(name) ?? 0
    if (used >= tool.maxCalls || this.total >= this.maxTotalCalls) return { ok: false, reason: 'limit' }
    const parsed = tool.parse(args)
    if (parsed === null) return { ok: false, reason: 'bad_args' }
    this.counts.set(name, used + 1)
    this.total++
    try {
      return { ok: true, result: (await tool.run(this.ctx, parsed)) as R }
    } catch {
      return { ok: false, reason: 'error' }
    }
  }
}

/** Ayudas de validación de argumentos. */
export const argText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim().slice(0, max)
  return s.length ? s : null
}
export const argIds = (v: unknown, max: number): number[] | null => {
  if (!Array.isArray(v)) return null
  const ids = [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, max)
  return ids.length ? ids : null
}
