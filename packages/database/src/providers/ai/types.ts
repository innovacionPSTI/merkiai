/**
 * HU-135 · ADR-014 · Contrato de la capa de proveedor de IA.
 *
 * Toda función de IA pasa por `runAITask` (pipeline.ts); ningún código llama a
 * un proveedor directamente. El proveedor solo sabe generar, embeber o crear
 * imágenes: los guardrails, límites, validación y registro viven en la tubería.
 */

/** Tareas de IA registradas (cada una con su modelo aprobado en models.ts). */
export type AITask =
  | 'product_copy'   // IA-01 · descripción + SEO de producto
  | 'translate'      // HU-118 · traducción de contenido
  | 'block_copy'     // HU-223 · textos de un bloque del Constructor
  | 'site_design'    // HU-224 · «vestir la web»
  | 'assistant'      // HU-138 · asistente de compra
  | 'insights'       // HU-142 · resumen de patrones
  | 'embed_text'     // HU-137/119 · embeddings de texto
  | 'embed_image'    // HU-139 · embeddings de imagen
  | 'image'          // HU-144 · generación de imágenes

export type AIProviderName = 'anthropic' | 'openai' | 'google' | 'cohere' | 'voyage' | 'mock'

export interface AIMessage {
  role: 'user' | 'assistant'
  content: string
}

/** Especificación JSON (subconjunto) para salida estructurada. */
export interface JsonSchemaObject {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
  additionalProperties?: boolean
}

export interface GenerateRequest {
  model: string
  system: string
  messages: AIMessage[]
  maxOutputTokens: number
  temperature?: number
  /** Si viene, el proveedor debe devolver un objeto que cumpla este esquema. */
  output?: { name: string; description: string; schema: JsonSchemaObject }
  /** Corta la llamada si se excede (ms). */
  timeoutMs?: number
}

export interface Usage {
  inputTokens: number
  outputTokens: number
}

export interface GenerateResult {
  /** Texto libre (si no se pidió salida estructurada). */
  text?: string
  /** Objeto estructurado (si se pidió `output`). Sin validar: lo valida la tubería. */
  data?: unknown
  usage: Usage
  stopReason?: string
}

export interface EmbedRequest {
  model: string
  inputs: string[]
  kind: 'query' | 'document'
  timeoutMs?: number
}

export interface EmbedResult {
  vectors: number[][]
  usage: Usage
}

export interface AIProvider {
  readonly name: AIProviderName
  generate(req: GenerateRequest): Promise<GenerateResult>
  embed?(req: EmbedRequest): Promise<EmbedResult>
}

/** Error del proveedor con código abstracto (nunca expone la llave ni el cuerpo crudo). */
export class AIProviderError extends Error {
  constructor(
    public readonly code: 'auth' | 'rate_limited' | 'unavailable' | 'bad_request' | 'timeout' | 'invalid_output',
    message: string,
  ) {
    super(message)
  }
}
