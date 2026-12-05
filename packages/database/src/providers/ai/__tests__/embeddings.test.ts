/**
 * HU-137 / HU-473 / HU-119 · Embeddings: adaptadores, documento indexado,
 * indexado incremental y búsqueda con respaldo a texto.
 */
import { VoyageEmbeddings, CohereEmbeddings, embeddingsFromEnv, EMBEDDING_DIMS, type EmbeddingProvider } from '../embeddings'
import { buildProductEmbeddingDoc, contentHash, indexProducts, semanticProductMatches, mergeSearchIds } from '../../../queries/product-embeddings'

const vec = (x = 0.1) => Array.from({ length: EMBEDDING_DIMS }, () => x)
const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response

describe('adaptadores', () => {
  it('Voyage: input_type, dimensión 1024 y orden por index', async () => {
    const f = jest.fn().mockResolvedValue(okJson({ data: [{ index: 1, embedding: vec(0.2) }, { index: 0, embedding: vec(0.1) }], usage: { total_tokens: 7 } }))
    const p = new VoyageEmbeddings('k', undefined, f as unknown as typeof fetch)
    const r = await p.embed({ inputs: ['a', 'b'], kind: 'query' })
    const body = JSON.parse(f.mock.calls[0][1].body)
    expect(body).toMatchObject({ model: 'voyage-4', input_type: 'query', output_dimension: 1024 })
    expect(f.mock.calls[0][1].headers.authorization).toBe('Bearer k')
    expect(r.vectors[0][0]).toBe(0.1)
    expect(r.usage.inputTokens).toBe(7)
  })
  it('Cohere: search_document y float', async () => {
    const f = jest.fn().mockResolvedValue(okJson({ embeddings: { float: [vec()] }, meta: { billed_units: { input_tokens: 3 } } }))
    const p = new CohereEmbeddings('k', undefined, f as unknown as typeof fetch)
    await p.embed({ inputs: ['a'], kind: 'document' })
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ model: 'embed-v4.0', input_type: 'search_document', embedding_types: ['float'], output_dimension: 1024 })
  })
  it('rechaza dimensión incorrecta y mapea errores sin exponer el cuerpo', async () => {
    const bad = jest.fn().mockResolvedValue(okJson({ data: [{ index: 0, embedding: [1, 2, 3] }] }))
    await expect(new VoyageEmbeddings('k', undefined, bad as unknown as typeof fetch).embed({ inputs: ['a'], kind: 'query' })).rejects.toMatchObject({ code: 'invalid_output' })
    const e401 = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ detail: 'secreto' }) })
    await expect(new VoyageEmbeddings('k', undefined, e401 as unknown as typeof fetch).embed({ inputs: ['a'], kind: 'query' })).rejects.toMatchObject({ code: 'auth' })
  })
  it('embeddingsFromEnv: Voyage primero, Cohere después, nada sin llave; en producción solo aprobados', () => {
    expect(embeddingsFromEnv({})).toBeNull()
    expect(embeddingsFromEnv({ AI_COHERE_API_KEY: 'c' })?.name).toBe('cohere')
    expect(embeddingsFromEnv({ AI_COHERE_API_KEY: 'c', AI_VOYAGE_API_KEY: 'v' })?.name).toBe('voyage')
    expect(embeddingsFromEnv({ AI_VOYAGE_API_KEY: 'v', VERCEL_ENV: 'production' })).toBeNull()
  })
})

describe('documento indexado', () => {
  it('determinista (orden de opciones) e incluye solo datos del comerciante', () => {
    const a = buildProductEmbeddingDoc({ id: 1, name: 'Café', category: 'Bebidas', options: { Peso: ['500 g', '250 g'], Molienda: ['Fina'] }, description: 'Notas de chocolate' })
    const b = buildProductEmbeddingDoc({ id: 1, name: 'Café', category: 'Bebidas', options: { Molienda: ['Fina'], Peso: ['250 g', '500 g', '250 g'] }, description: 'Notas de chocolate' })
    expect(a).toBe(b)
    expect(a).toContain('Peso: 250 g, 500 g')
    expect(contentHash(a, 'm1')).not.toBe(contentHash(a, 'm2'))
  })
})

function fakeDb(existing: Array<{ product_id: number; content_hash: string; model: string }>, rpc?: unknown) {
  const upserts: unknown[] = []
  const chain: Record<string, unknown> = {}
  for (const k of ['select', 'eq', 'in']) chain[k] = () => chain
  ;(chain as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: existing, error: null })
  const db = {
    from: () => ({ ...chain, upsert: async (rows: unknown[]) => { upserts.push(...rows); return { error: null } } }),
    rpc: async () => rpc ?? { data: [], error: null },
  }
  return { db: db as never, upserts }
}

const provider = (impl?: EmbeddingProvider['embed']): EmbeddingProvider => ({
  name: 'mock' as never, model: 'm1',
  embed: impl ?? (async ({ inputs }) => ({ vectors: inputs.map(() => vec()), usage: { inputTokens: inputs.length, outputTokens: 0 } })),
})

describe('indexProducts', () => {
  it('solo embebe lo que cambió para el modelo actual', async () => {
    const p1 = { id: 1, name: 'A' }; const p2 = { id: 2, name: 'B' }
    const { db, upserts } = fakeDb([{ product_id: 1, content_hash: contentHash(buildProductEmbeddingDoc(p1), 'm1'), model: 'm1' }, { product_id: 2, content_hash: 'x', model: 'm1' }])
    const r = await indexProducts(db, 't1', provider(), [p1, p2])
    expect(r).toMatchObject({ indexed: 1, skipped: 1, failed: 0 })
    expect(upserts).toHaveLength(1)
    expect(upserts[0]).toMatchObject({ tenant_id: 't1', product_id: 2, model: 'm1' })
  })
  it('cuenta fallas del proveedor sin lanzar', async () => {
    const { db } = fakeDb([])
    const r = await indexProducts(db, 't1', provider(async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }) }), [{ id: 1, name: 'A' }])
    expect(r.failed).toBe(1)
  })
})

describe('búsqueda semántica', () => {
  it('null sin proveedor, consulta corta o falla (→ texto)', async () => {
    const { db } = fakeDb([])
    expect(await semanticProductMatches(db, null, 'zapatos')).toBeNull()
    expect(await semanticProductMatches(db, provider(), 'ab')).toBeNull()
    expect(await semanticProductMatches(db, provider(async () => { throw new Error('x') }), 'zapatos')).toBeNull()
    const { db: dbErr } = fakeDb([], { data: null, error: { message: 'sin migración' } })
    expect(await semanticProductMatches(dbErr, provider(), 'zapatos')).toBeNull()
  })
  it('devuelve ids de la RPC y mergeSearchIds pone semánticos primero sin duplicar', async () => {
    const { db } = fakeDb([], { data: [{ product_id: '5', similarity: '0.8' }], error: null })
    expect(await semanticProductMatches(db, provider(), 'algo para el frío')).toEqual([{ product_id: 5, similarity: 0.8 }])
    expect(mergeSearchIds([5, 2], [2, 9], 3)).toEqual([5, 2, 9])
  })
})
