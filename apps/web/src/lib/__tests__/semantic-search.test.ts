/**
 * @jest-environment node
 *
 * HU-119 · caché y tope por tienda; sin proveedor → solo texto.
 */
const mockMatches = jest.fn()
const mockEnabled = jest.fn()
jest.mock('@merkiai/database', () => ({
  aiEnabledForTenant: (...a: unknown[]) => mockEnabled(...a),
  embeddingsFromEnv: () => null,
  semanticProductMatches: (...a: unknown[]) => mockMatches(...a),
}))
import { semanticProductIds, __resetSemanticSearch, SEMANTIC_CALLS_PER_MINUTE } from '../semantic-search'

const provider = { name: 'mock', model: 'm1', embed: jest.fn() } as never
const db = {} as never

beforeEach(() => { __resetSemanticSearch(); mockEnabled.mockReset().mockResolvedValue(true); mockMatches.mockReset().mockResolvedValue([{ product_id: 3, similarity: 0.9 }]) })

it('sin proveedor o consulta corta → [] (búsqueda por texto)', async () => {
  expect(await semanticProductIds(db, 't', 'abrigo', { provider: null })).toEqual([])
  expect(await semanticProductIds(db, 't', 'ab', { provider })).toEqual([])
  expect(mockMatches).not.toHaveBeenCalled()
})

it('cachea por tienda + consulta normalizada', async () => {
  expect(await semanticProductIds(db, 't', 'Abrigo  Rojo', { provider, now: 1 })).toEqual([3])
  expect(await semanticProductIds(db, 't', 'abrigo rojo', { provider, now: 2 })).toEqual([3])
  expect(mockMatches).toHaveBeenCalledTimes(1)
  await semanticProductIds(db, 'otra', 'abrigo rojo', { provider, now: 3 })
  expect(mockMatches).toHaveBeenCalledTimes(2)
})

it('respeta el tope de llamadas por tienda y minuto', async () => {
  for (let i = 0; i < SEMANTIC_CALLS_PER_MINUTE; i++) await semanticProductIds(db, 't', `consulta ${i}`, { provider, now: 10 })
  expect(await semanticProductIds(db, 't', 'otra consulta', { provider, now: 11 })).toEqual([])
  expect(mockMatches).toHaveBeenCalledTimes(SEMANTIC_CALLS_PER_MINUTE)
})

it('falla del proveedor → []', async () => {
  mockMatches.mockResolvedValueOnce(null)
  expect(await semanticProductIds(db, 't', 'bufanda', { provider })).toEqual([])
})

it('tienda con la IA apagada → [] sin llamar al proveedor (HU-477 AC-4)', async () => {
  mockEnabled.mockResolvedValue(false)
  expect(await semanticProductIds(db, 't', 'bufanda roja', { provider })).toEqual([])
  expect(mockMatches).not.toHaveBeenCalled()
})
