/**
 * HU-475 (base) · Registro de modelos aprobados por tarea (cadena de suministro).
 *
 * - Identificador EXACTO del modelo (sin alias «latest»).
 * - Garantías de datos del proveedor (no entrenamiento, retención) documentadas.
 * - `approved`: solo los modelos aprobados (pruebas HU-476 + planilla del caso)
 *   pueden usarse en producción; en staging/desarrollo se permiten para probar.
 * Cambiar un modelo = editar esta tabla en un PR + re-ejecutar las pruebas.
 */
import type { AIProviderName, AITask } from './types'

export interface ModelEntry {
  task: AITask
  provider: AIProviderName
  model: string
  /** Tope de tokens de entrada por petición (HU-474). */
  maxInputTokens: number
  /** Tope de tokens de salida por petición (HU-474). */
  maxOutputTokens: number
  temperature: number
  timeoutMs: number
  /** Aprobado para producción (planilla dimensión 8 + pruebas de integridad). */
  approved: boolean
  /** Caso de uso que documenta la tarea (casos-uso-ia/). */
  useCase: string
  dataPolicy: { noTraining: boolean; retention: string }
}

const ANTHROPIC_POLICY = { noTraining: true, retention: 'Según el acuerdo comercial de la API; sin entrenamiento con datos de clientes (verificar al aprobar).' }

export const MODEL_REGISTRY: Record<AITask, ModelEntry | null> = {
  product_copy: { task: 'product_copy', provider: 'anthropic', model: 'claude-haiku-5-5', maxInputTokens: 4_000, maxOutputTokens: 1_200, temperature: 0.4, timeoutMs: 20_000, approved: false, useCase: 'CU-IA-01', dataPolicy: ANTHROPIC_POLICY },
  translate: { task: 'translate', provider: 'anthropic', model: 'claude-haiku-5-5', maxInputTokens: 8_000, maxOutputTokens: 4_000, temperature: 0.2, timeoutMs: 30_000, approved: false, useCase: 'CU-IA-01', dataPolicy: ANTHROPIC_POLICY },
  block_copy: { task: 'block_copy', provider: 'anthropic', model: 'claude-haiku-5-5', maxInputTokens: 4_000, maxOutputTokens: 1_500, temperature: 0.5, timeoutMs: 20_000, approved: false, useCase: 'CU-IA-02', dataPolicy: ANTHROPIC_POLICY },
  site_design: { task: 'site_design', provider: 'anthropic', model: 'claude-sonnet-5-5', maxInputTokens: 12_000, maxOutputTokens: 8_000, temperature: 0.5, timeoutMs: 60_000, approved: false, useCase: 'CU-IA-02', dataPolicy: ANTHROPIC_POLICY },
  assistant: { task: 'assistant', provider: 'anthropic', model: 'claude-haiku-5-5', maxInputTokens: 8_000, maxOutputTokens: 800, temperature: 0.3, timeoutMs: 20_000, approved: false, useCase: 'CU-IA-04', dataPolicy: ANTHROPIC_POLICY },
  insights: { task: 'insights', provider: 'anthropic', model: 'claude-sonnet-5-5', maxInputTokens: 8_000, maxOutputTokens: 1_500, temperature: 0.2, timeoutMs: 30_000, approved: false, useCase: 'CU-IA-08', dataPolicy: ANTHROPIC_POLICY },
  // Embeddings de texto: proveedor por llave y aprobación en embeddings.ts (EMBEDDING_MODEL_APPROVAL).
  embed_text: null,
  // Pendientes de su adaptador.
  embed_image: null,
  image: null,
}

export function modelFor(task: AITask): ModelEntry | null {
  return MODEL_REGISTRY[task] ?? null
}
