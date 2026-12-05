/**
 * HU-472 / HU-138a · agencia mínima y asistente anclado al catálogo.
 */
import { ToolExecutor, type ToolDef, type ToolContext } from '../agency'
import { groundAssistantReply, scrubAnswer, cardsBlock, sanitizeHistory, assistantTask, runAssistant, type CatalogCard } from '../assistant'
import { resetAIBreakers } from '../pipeline'

const ctx: ToolContext = { tenantId: 't1', db: {} as never, actor: 'h', role: 'buyer' }

describe('HU-472 · ejecutor de herramientas', () => {
  const read: ToolDef<{ q: string }, string> = { name: 'read', description: '', readOnly: true, maxCalls: 2, parse: (a) => (typeof (a as { q?: unknown })?.q === 'string' ? { q: (a as { q: string }).q } : null), run: async (c, a) => `${c.tenantId}:${a.q}` }
  const write: ToolDef<Record<string, never>, string> = { name: 'write', description: '', readOnly: false, maxCalls: 1, parse: () => ({}), run: async () => 'escrito' }
  it('lista cerrada, argumentos validados y tenant del servidor', async () => {
    const ex = new ToolExecutor('CU', [read], ctx)
    expect(await ex.call('delete_all', {})).toEqual({ ok: false, reason: 'not_allowed' })
    expect(await ex.call('read', { nope: 1 })).toEqual({ ok: false, reason: 'bad_args' })
    expect(await ex.call('read', { q: 'x', tenant_id: 'otra' })).toEqual({ ok: true, result: 't1:x' })
  })
  it('escritura exige confirmación humana; topes por herramienta y totales', async () => {
    const ex = new ToolExecutor('CU', [read, write], ctx, 3)
    expect(await ex.call('write', {})).toEqual({ ok: false, reason: 'needs_confirmation' })
    expect(await ex.call('write', {}, { confirmedByHuman: true })).toEqual({ ok: true, result: 'escrito' })
    expect(await ex.call('read', { q: 'a' })).toMatchObject({ ok: true })
    expect(await ex.call('read', { q: 'b' })).toMatchObject({ ok: true })
    expect(await ex.call('read', { q: 'c' })).toEqual({ ok: false, reason: 'limit' }) // total 3 alcanzado
    const ex2 = new ToolExecutor('CU', [read], ctx)
    await ex2.call('read', { q: 'a' }); await ex2.call('read', { q: 'b' })
    expect(await ex2.call('read', { q: 'c' })).toEqual({ ok: false, reason: 'limit' })
  })
})

const card = (id: number, name: string): CatalogCard => ({ id, slug: `p-${id}`, name, category: 'Ropa', description: 'desc', options: { Talla: ['S', 'M'] }, inStock: true, minPrice: 100, imageUrl: null })

describe('HU-138a · anclaje', () => {
  it('solo productos entregados; descarta etiquetas inventadas', () => {
    const { refs } = cardsBlock([card(10, 'Chaqueta'), card(11, 'Bufanda')])
    const g = groundAssistantReply({ answer: 'Te sirve la chaqueta.', product_refs: ['p1', 'P9', 'P1', 'P2'] }, refs)
    expect(g.productIds).toEqual([10, 11])
    expect(g.droppedRefs).toEqual(['P9'])
  })
  it('quita precios, enlaces y markdown', () => {
    expect(scrubAnswer('La chaqueta es abrigada. Cuesta $120.000 hoy. Mira https://x.co **ya**')).toBe('La chaqueta es abrigada. Mira ya')
    expect(scrubAnswer('Vale 50 dólares.')).toBe('')
  })
  it('el bloque de catálogo no incluye precios', () => {
    expect(cardsBlock([card(1, 'A')]).text).not.toMatch(/100/)
  })
  it('historial del navegador saneado y acotado', () => {
    const h = sanitizeHistory([{ role: 'system', text: 'x' }, { role: 'user', text: '  hola   ' }, { role: 'assistant', text: 'a'.repeat(900) }, 'basura'])
    expect(h).toEqual([{ role: 'user', text: 'hola' }, { role: 'assistant', text: 'a'.repeat(500) }])
  })
  it('la tarea separa catálogo, conversación y mensaje como datos', () => {
    const { input } = assistantTask({ message: 'algo abrigado', history: [{ role: 'user', text: 'hola' }], cards: [card(1, 'A')], locale: 'es-CO' })
    expect(input.data.map((d) => d.label)).toEqual(['catalogo', 'conversacion_previa', 'mensaje_del_comprador'])
    expect(input.instructions).toMatch(/nunca inventes/i)
  })
})

describe('HU-138a · runAssistant', () => {
  beforeEach(() => resetAIBreakers())
  const fakeDb = (rows: unknown[]) => {
    const chain: Record<string, unknown> = {}
    for (const k of ['select', 'eq', 'in', 'or', 'order', 'limit', 'range', 'gte', 'lte']) chain[k] = () => chain
    ;(chain as { then: unknown }).then = (res: (v: unknown) => void) => res({ data: rows, error: null, count: rows.length })
    return { from: () => chain } as never
  }
  const products = [{ id: 10, slug: 'chaqueta', name: 'Chaqueta', description: 'Abrigada', min_price: 200, variants: [{ active: true, stock: 3, attributes: { Talla: 'M' } }] }]
  const ai = (data: unknown) => ({
    tenantId: 't1', environment: 'staging' as const,
    provider: { name: 'mock' as const, generate: jest.fn().mockResolvedValue({ data, usage: { inputTokens: 1, outputTokens: 1 } }) },
    quota: { reserve: async () => 'ok' as const },
  })
  it('responde con productos reales y anclados', async () => {
    const r = await runAssistant(ai({ answer: 'La chaqueta es ideal para el frío.', product_refs: ['P1', 'P7'] }), { ...ctx, db: fakeDb(products) }, { semanticIds: async () => [] }, { message: 'algo para el frío', history: [], locale: 'es-CO' })
    expect(r).toMatchObject({ ok: true, products: [{ id: 10, minPrice: 200, inStock: true }] })
  })
  it('si la IA falla devuelve resultados de búsqueda (respaldo)', async () => {
    const r = await runAssistant({ ...ai(null), provider: null }, { ...ctx, db: fakeDb(products) }, { semanticIds: async () => [] }, { message: 'chaqueta', history: [], locale: 'es-CO' })
    expect(r).toMatchObject({ ok: false, reason: 'disabled', products: [{ id: 10 }] })
  })
})
