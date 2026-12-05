/**
 * HU-137 · Embeddings de texto (ADR-014 §2.2). Proveedores intercambiables con la
 * MISMA dimensión (1024) para que cambiar de proveedor sea reindexar, no migrar.
 *
 *  - Voyage  (`voyage-4`,   input_type query|document, output_dimension 1024)
 *  - Cohere  (`embed-v4.0`, input_type search_query|search_document, output_dimension 1024)
 *
 * Se elige por la llave presente (Voyage primero). Sin llave → null: la búsqueda
 * sigue con texto completo (HU-119 AC-2). Errores → códigos abstractos.
 */
import { AIProviderError, type AIProviderName, type EmbedRequest, type EmbedResult } from './types'

export const EMBEDDING_DIMS = 1024
const MAX_BATCH = 96

type Fetch = typeof fetch

export interface EmbeddingProvider {
  readonly name: AIProviderName
  /** Identificador EXACTO guardado con cada vector (cambiarlo exige reindexar). */
  readonly model: string
  embed(req: Omit<EmbedRequest, 'model'>): Promise<EmbedResult>
}

async function post(doFetch: Fetch, url: string, key: string, body: unknown, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res: Response
  try {
    res = await doFetch(url, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal })
  } catch (e) {
    throw new AIProviderError((e as Error)?.name === 'AbortError' ? 'timeout' : 'unavailable', 'no se pudo contactar al proveedor de embeddings')
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    const code = res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'rate_limited' : res.status >= 400 && res.status < 500 ? 'bad_request' : 'unavailable'
    throw new AIProviderError(code, `proveedor de embeddings respondió ${res.status}`)
  }
  const json = await res.json().catch(() => null)
  if (!json) throw new AIProviderError('invalid_output', 'respuesta ilegible del proveedor de embeddings')
  return json
}

function checkVectors(vectors: unknown, n: number): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== n) throw new AIProviderError('invalid_output', 'número de vectores inesperado')
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== EMBEDDING_DIMS || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
      throw new AIProviderError('invalid_output', 'vector con dimensión o valores inválidos')
    }
  }
  return vectors as number[][]
}

const clean = (inputs: string[]) => inputs.map((s) => (s ?? '').slice(0, 8000))

export class VoyageEmbeddings implements EmbeddingProvider {
  readonly name = 'voyage' as const
  constructor(private readonly key: string, readonly model = 'voyage-4', private readonly doFetch: Fetch = fetch) {
    if (!key) throw new AIProviderError('auth', 'sin API key de embeddings')
  }
  async embed(req: Omit<EmbedRequest, 'model'>): Promise<EmbedResult> {
    if (req.inputs.length === 0) return { vectors: [], usage: { inputTokens: 0, outputTokens: 0 } }
    if (req.inputs.length > MAX_BATCH) throw new AIProviderError('bad_request', 'lote demasiado grande')
    const json = (await post(this.doFetch, 'https://api.voyageai.com/v1/embeddings', this.key, {
      input: clean(req.inputs), model: this.model, input_type: req.kind, output_dimension: EMBEDDING_DIMS,
    }, req.timeoutMs ?? 15_000)) as { data?: Array<{ embedding: number[]; index: number }>; usage?: { total_tokens?: number } }
    const data = [...(json.data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding)
    return { vectors: checkVectors(data, req.inputs.length), usage: { inputTokens: json.usage?.total_tokens ?? 0, outputTokens: 0 } }
  }
}

export class CohereEmbeddings implements EmbeddingProvider {
  readonly name = 'cohere' as const
  constructor(private readonly key: string, readonly model = 'embed-v4.0', private readonly doFetch: Fetch = fetch) {
    if (!key) throw new AIProviderError('auth', 'sin API key de embeddings')
  }
  async embed(req: Omit<EmbedRequest, 'model'>): Promise<EmbedResult> {
    if (req.inputs.length === 0) return { vectors: [], usage: { inputTokens: 0, outputTokens: 0 } }
    if (req.inputs.length > MAX_BATCH) throw new AIProviderError('bad_request', 'lote demasiado grande')
    const json = (await post(this.doFetch, 'https://api.cohere.com/v2/embed', this.key, {
      model: this.model, texts: clean(req.inputs), input_type: req.kind === 'query' ? 'search_query' : 'search_document',
      embedding_types: ['float'], output_dimension: EMBEDDING_DIMS,
    }, req.timeoutMs ?? 15_000)) as { embeddings?: { float?: number[][] }; meta?: { billed_units?: { input_tokens?: number } } }
    return { vectors: checkVectors(json.embeddings?.float, req.inputs.length), usage: { inputTokens: json.meta?.billed_units?.input_tokens ?? 0, outputTokens: 0 } }
  }
}

/**
 * HU-475 · Modelos de embeddings aprobados para producción (planilla CU-IA-03 +
 * prueba con catálogo real). En staging/desarrollo se permiten para probar.
 */
export const EMBEDDING_MODEL_APPROVAL: Record<string, boolean> = {
  'voyage-4': false,
  'embed-v4.0': false,
}

/**
 * Proveedor de embeddings de la plataforma desde el entorno. Sin llave → null.
 * En producción, null si el modelo no está aprobado (la búsqueda sigue por texto).
 */
export function embeddingsFromEnv(env: Record<string, string | undefined>, doFetch?: Fetch): EmbeddingProvider | null {
  const p = rawEmbeddingsFromEnv(env, doFetch)
  if (p && env.VERCEL_ENV === 'production' && !EMBEDDING_MODEL_APPROVAL[p.model]) return null
  return p
}

function rawEmbeddingsFromEnv(env: Record<string, string | undefined>, doFetch?: Fetch): EmbeddingProvider | null {
  const voyage = env.AI_VOYAGE_API_KEY?.trim()
  if (voyage) return new VoyageEmbeddings(voyage, undefined, doFetch)
  const cohere = env.AI_COHERE_API_KEY?.trim()
  if (cohere) return new CohereEmbeddings(cohere, undefined, doFetch)
  return null
}
